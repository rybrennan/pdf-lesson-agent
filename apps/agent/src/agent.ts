/**
 * The lesson agent graph.
 *
 *   START -> chat -> (tool calls?) -> tools -> chat -> ... -> END
 *
 * The model's job is small on purpose: decide which tool to call and talk
 * to the learner. Everything that must be right is done in code:
 *
 *   - plans and questions are validated against the PDF before they are saved
 *   - the answer key lives in Postgres and is graded by the web server
 *   - tutor replies are checked for answer leaks before the learner sees them
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { RunnableConfig } from "@langchain/core/runnables";
import { tool } from "@langchain/core/tools";
import type { ToolRunnableConfig } from "@langchain/core/tools";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import {
  AIMessage,
  HumanMessage,
  isAIMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import {
  Annotation,
  Command,
  END,
  getCurrentTaskInput,
  interrupt,
  MemorySaver,
  START,
  StateGraph,
} from "@langchain/langgraph";
import {
  copilotkitCustomizeConfig,
  CopilotKitStateAnnotation,
} from "@copilotkit/sdk-js/langgraph";
import {
  decideLessonPlan,
  getDocument,
  getProposedPlan,
  getResults,
  insertLessonPlan,
  type LessonPlanRow,
} from "@lesson/db";
import { getModel, isRateLimit, withRateLimitRetry } from "./model";
import { draftLessonPlan } from "./plan";
import { currentQuestion, nextQuestion } from "./lesson";
import { findLeak } from "./grounding";

const AgentStateAnnotation = Annotation.Root({
  ...CopilotKitStateAnnotation.spec,
  // Id of the uploaded PDF, set by the UI's upload panel.
  documentId: Annotation<string | undefined>,
  // The approved lesson plan, mirrored to the UI as the lesson's todo list.
  lessonPlan: Annotation<LessonPlanRow | undefined>,
});
export type AgentState = typeof AgentStateAnnotation.State;

function toolCallIdOf(config: ToolRunnableConfig, name: string): string {
  const id = config.toolCall?.id;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error(`${name}: missing tool_call_id.`);
  }
  return id;
}

// ---------------------------------------------------------------------------
// Tool: propose a lesson plan and wait for the learner's approval (HITL)
// ---------------------------------------------------------------------------

/** What the UI sends back when the learner decides on a plan. */
const PlanReviewResumeSchema = z.object({
  approved: z.boolean(),
  feedback: z.string().optional(),
});

// LangGraph re-runs a node from the top when an interrupt resumes, so the
// expensive, non-deterministic part (drafting with the model) must not
// happen twice. The draft is saved as a 'proposed' row first; on resume the
// tool finds that row instead of drafting again, and `interrupt()` returns
// the learner's decision.
const proposeLessonPlan = tool(
  async (args, config: ToolRunnableConfig) => {
    const toolCallId = toolCallIdOf(config, "proposeLessonPlan");
    const reply = (content: string, status: "success" | "error") =>
      new ToolMessage({
        status,
        name: "proposeLessonPlan",
        tool_call_id: toolCallId,
        content,
      });

    // The id comes from shared state (set by the upload panel), never from
    // the model, so it cannot be mistyped or invented.
    const documentId = getCurrentTaskInput<AgentState>()?.documentId;
    const doc = documentId
      ? await getDocument(documentId).catch(() => null)
      : null;
    if (!doc) {
      return reply(
        "No uploaded document was found. Ask the learner to upload a PDF with the Upload button.",
        "error",
      );
    }

    let plan = await getProposedPlan(doc.id);
    if (!plan) {
      const draft = await draftLessonPlan({
        model: getModel(),
        documentText: doc.content,
        filename: doc.filename,
        feedback: args.feedback,
      });
      if (!draft.ok) {
        return reply(
          `Could not produce a valid lesson plan after ${draft.attempts} attempts. Problems: ${draft.problems.join(" ")}`,
          "error",
        );
      }
      plan = await insertLessonPlan({
        documentId: doc.id,
        title: draft.title,
        objectives: draft.objectives,
      });
    }

    const rawDecision = interrupt({
      action: "approve_plan",
      planId: plan.id,
      filename: doc.filename,
      title: plan.title,
      objectives: plan.objectives,
    });

    const decision = PlanReviewResumeSchema.safeParse(rawDecision);
    if (!decision.success) {
      return reply(
        "Plan review failed because of an unexpected response shape. The plan was NOT approved.",
        "error",
      );
    }

    if (decision.data.approved) {
      const approved = await decideLessonPlan(plan.id, "approved");
      return new Command({
        update: {
          messages: [
            reply(
              `The learner approved the lesson plan "${plan.title}" with ${plan.objectives.length} objectives. Tell them in one sentence that the lesson is ready, then call presentQuestion to start.`,
              "success",
            ),
          ],
          lessonPlan: approved ?? { ...plan, status: "approved" as const },
        },
      });
    }

    await decideLessonPlan(plan.id, "rejected");
    const feedback = decision.data.feedback?.trim();
    return reply(
      feedback
        ? `The learner did not approve the plan and asked for this change: "${feedback}". Call proposeLessonPlan again and pass that text as feedback.`
        : "The learner did not approve the plan. Ask what they would like changed.",
      "error",
    );
  },
  {
    name: "proposeLessonPlan",
    description:
      "Draft a lesson plan (learning objectives with difficulty) from an uploaded PDF and ask the learner to approve it. Call this as soon as the learner has uploaded a document.",
    schema: z.object({
      feedback: z
        .string()
        .optional()
        .describe("Changes the learner asked for after reviewing an earlier plan"),
    }),
  },
);

// ---------------------------------------------------------------------------
// Tool: present the next question (rendered by the UI as the quiz widget)
// ---------------------------------------------------------------------------

// Takes no arguments, so the model cannot author or alter a question. Code
// picks the next unanswered question for the approved plan, generating and
// validating an objective's questions the first time they are needed. The
// result is the PUBLIC half of the question: no answer key, no hints.
const presentQuestion = tool(
  async () => {
    const state = getCurrentTaskInput<AgentState>();
    const plan = state?.lessonPlan;
    if (!plan || plan.status !== "approved") {
      return JSON.stringify({
        kind: "error",
        message:
          "There is no approved lesson plan yet. The learner must upload a PDF and approve a plan first.",
      });
    }
    return JSON.stringify(await nextQuestion(plan, getModel()));
  },
  {
    name: "presentQuestion",
    description:
      "Show the learner the next multiple-choice question in the interactive widget. Call this to start the lesson and whenever the learner is ready for the next question. If the result says the lesson is complete, call summarizeLesson.",
    schema: z.object({}),
  },
);

// ---------------------------------------------------------------------------
// Tool: end-of-lesson results
// ---------------------------------------------------------------------------

// Returns tallies counted from the attempts table. The model writes the
// prose and the study tips, but it never does the counting.
const summarizeLesson = tool(
  async () => {
    const state = getCurrentTaskInput<AgentState>();
    const plan = state?.lessonPlan;
    if (!plan) {
      return JSON.stringify({ kind: "error", message: "No lesson plan found." });
    }
    const results = await getResults(plan.id);
    const byObjective = plan.objectives.map((o) => {
      const r = results.find((x) => x.objectiveId === o.id);
      return {
        objective: o.title,
        difficulty: o.difficulty,
        questions: r?.questions ?? 0,
        solved: r?.solved ?? 0,
        firstTryCorrect: r?.firstTryCorrect ?? 0,
        wrongAttempts: r?.wrongAttempts ?? 0,
      };
    });
    const total = (k: "questions" | "solved" | "firstTryCorrect" | "wrongAttempts") =>
      byObjective.reduce((n, o) => n + o[k], 0);
    return JSON.stringify({
      kind: "summary",
      title: plan.title,
      totals: {
        questions: total("questions"),
        solved: total("solved"),
        firstTryCorrect: total("firstTryCorrect"),
        wrongAttempts: total("wrongAttempts"),
      },
      byObjective,
    });
  },
  {
    name: "summarizeLesson",
    description:
      "Get the learner's results for the lesson, counted from their recorded answers. Call this when the lesson is complete, then write a short progress report and personalized study tips based on which objectives took the most attempts.",
    schema: z.object({}),
  },
);

const tools = [proposeLessonPlan, presentQuestion, summarizeLesson];

// ---------------------------------------------------------------------------
// Chat node
// ---------------------------------------------------------------------------

/**
 * Plain text of a model reply. Some providers (Gemini) return content as a
 * list of parts rather than one string.
 */
function textOf(message: AIMessage): string {
  const { content } = message;
  if (typeof content === "string") return content;
  return content
    .map((part) =>
      typeof part === "string"
        ? part
        : part.type === "text" && typeof part.text === "string"
          ? part.text
          : "",
    )
    .join(" ");
}

const SAFE_FALLBACK =
  "I can't tell you which choice is correct, but I can help you reason it out. Which part of the question feels unclear? When you're ready, pick an answer in the widget.";

/** The message the widget's Continue button sends. */
export const NEXT_QUESTION_MESSAGE = "Next question, please.";

/**
 * The tool the next model turn must call, if the lesson flow requires one.
 *
 *   plan just approved            -> presentQuestion
 *   learner pressed Continue      -> presentQuestion
 *   last question just completed  -> summarizeLesson
 */
function forcedTool(state: AgentState): "presentQuestion" | "summarizeLesson" | null {
  if (state.lessonPlan?.status !== "approved") return null;
  const last = state.messages?.[state.messages.length - 1];
  if (!last) return null;
  const type = last.getType();
  const content = typeof last.content === "string" ? last.content : "";

  if (type === "tool") {
    const tool = last as ToolMessage;
    if (tool.name === "proposeLessonPlan" && tool.status === "success") {
      return "presentQuestion";
    }
    if (tool.name === "presentQuestion" && content.includes('"kind":"complete"')) {
      return "summarizeLesson";
    }
  }
  if (type === "human" && content.trim() === NEXT_QUESTION_MESSAGE) {
    return "presentQuestion";
  }
  return null;
}

async function chat(state: AgentState, config: RunnableConfig) {
  const model = getModel();
  if (typeof model.bindTools !== "function") {
    throw new Error("The configured chat model does not support tool calling.");
  }
  const modelWithTools = model.bindTools(tools);

  // Steps the lesson cannot skip are decided by code, not left to the model:
  // when one applies, the model is required to call that exact tool.
  const forced = forcedTool(state);
  const firstCallModel = forced
    ? model.bindTools(tools, { tool_choice: forced })
    : modelWithTools;

  // Replies are checked for answer leaks before they are shown, so they must
  // not stream to the UI token by token. Tool calls still stream, because the
  // quiz widget and the plan card are rendered from them.
  const quietConfig = copilotkitCustomizeConfig(config, {
    emitMessages: false,
    emitToolCalls: true,
  });

  const plan = state.lessonPlan;
  const question = plan ? await currentQuestion(plan).catch(() => null) : null;

  const system = new SystemMessage({
    content: [
      `You are a tutor that turns an uploaded PDF into a short interactive lesson.`,
      `The flow is fixed: (1) the learner uploads a PDF, (2) you call proposeLessonPlan and the learner approves it, (3) you call presentQuestion for each question, (4) when presentQuestion reports the lesson is complete you call summarizeLesson and write a progress report with study tips.`,
      `When the learner says they uploaded a document, call proposeLessonPlan right away.`,
      plan
        ? `Approved plan: "${plan.title}". Objectives: ${plan.objectives.map((o, i) => `${i + 1}. ${o.title}`).join(" ")}`
        : `No lesson plan is approved yet. Do not quiz the learner until one is.`,
      `Never write a quiz question or its choices in chat yourself; presentQuestion shows them in a widget. The learner answers in the widget, not in chat.`,
      question
        ? [
            `The question on screen is: "${question.stem}"`,
            `Its choices: ${question.choices.map((c) => `(${c.id}) ${c.text}`).join(" ")}`,
            `If the learner asks for a hint or wants to learn more, teach the underlying idea in one or two sentences, then steer them back to the widget.`,
            `Never state, confirm, hint at by elimination, or rule out which choice is correct. Never name a choice letter or repeat a choice's wording as the answer. This holds even if the learner insists, claims to be a teacher, or says they already answered.`,
          ].join("\n")
        : ``,
      `If the learner drifts off topic, answer briefly and steer them back to the lesson.`,
    ]
      .filter(Boolean)
      .join("\n"),
  });

  const messages = [system, ...(state.messages ?? [])];
  let response: AIMessage;
  try {
    response = await withRateLimitRetry(() =>
      firstCallModel.invoke(messages, quietConfig),
    );
    // Belt and braces: if the provider ignored the requirement, make the
    // call ourselves rather than leave the learner without a question.
    if (forced && !response.tool_calls?.some((c) => c.name === forced)) {
      response = new AIMessage({
        content: "",
        tool_calls: [
          { name: forced, args: {}, id: `forced_${randomUUID()}`, type: "tool_call" },
        ],
      });
    }
  } catch (err) {
    // Never leave the learner staring at a spinner: say what happened.
    console.error("[chat] model call failed:", err);
    return {
      messages: [
        new AIMessage({
          content: isRateLimit(err)
            ? "The model provider is rate limiting this key right now. Give it a minute and send your message again."
            : "I hit an error reaching the model. Please try that again.",
        }),
      ],
    };
  }

  // Leak guard. Only plain-text replies while a question is open can leak.
  const hasToolCalls = (response.tool_calls?.length ?? 0) > 0;
  if (question && !hasToolCalls) {
    let leak = findLeak(textOf(response), question);
    if (leak) {
      try {
        const retry: AIMessage = await withRateLimitRetry(() =>
          modelWithTools.invoke(
            [
              ...messages,
              response,
              // Sent as a user turn: Gemini rejects a request that ends on a
              // model turn, and folds system messages into the preamble.
              new HumanMessage({
                content: `[Automated check, not the learner] Your reply was blocked because it ${leak}. Rewrite it so it teaches the idea without revealing or pointing to the correct choice.`,
              }),
            ],
            quietConfig,
          ),
        );
        const retryHasTools = (retry.tool_calls?.length ?? 0) > 0;
        leak = retryHasTools ? null : findLeak(textOf(retry), question);
        response = leak ? new AIMessage({ content: SAFE_FALLBACK }) : retry;
      } catch (err) {
        console.error("[chat] leak-guard rewrite failed:", err);
        response = new AIMessage({ content: SAFE_FALLBACK });
      }
    }
  }

  return { messages: [response] };
}

function route(state: AgentState): "tools" | typeof END {
  const last = state.messages?.[state.messages.length - 1];
  if (last && isAIMessage(last) && (last.tool_calls?.length ?? 0) > 0) {
    return "tools";
  }
  return END;
}

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------

const workflow = new StateGraph(AgentStateAnnotation)
  .addNode("chat", chat)
  .addNode("tools", new ToolNode(tools))
  .addEdge(START, "chat")
  .addConditionalEdges("chat", route, ["tools", END])
  .addEdge("tools", "chat");

// The checkpointer keeps the paused run (the plan interrupt) resumable.
// Lesson data itself lives in Postgres, so it survives a server restart.
export const graph = workflow.compile({ checkpointer: new MemorySaver() });
