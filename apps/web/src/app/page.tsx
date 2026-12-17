"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useCoAgent } from "@copilotkit/react-core";
import { CopilotChat } from "@copilotkit/react-ui";
import {
  useAgent,
  useCopilotKit,
  useInterrupt,
  useRenderTool,
} from "@copilotkit/react-core/v2";
import { PROGRESS_EVENT, QuizWidget } from "@/components/QuizWidget";
import { PLAN_KEY, startNewLesson } from "@/components/Providers";
import { PlanReview, parsePlanPayload } from "@/components/PlanReview";

type Objective = {
  id: string;
  title: string;
  difficulty: "beginner" | "intermediate" | "advanced";
  summary: string;
};

/** The slice of agent state this page reads. Mirrors the agent's annotation. */
type AgentState = {
  /** Set by the upload panel; the plan tool reads it from state. */
  documentId?: string;
  lessonPlan?: {
    id: string;
    documentId?: string;
    title: string;
    objectives: Objective[];
    status?: string;
  };
};

type UploadedDocument = {
  id: string;
  filename: string;
  pageCount: number;
  charCount: number;
};

export default function LessonPage() {
  const { agent } = useAgent();
  const { copilotkit } = useCopilotKit();

  // `useAgent` hands back a provisional agent until the runtime has synced.
  // Tool renderers are registered once and would keep that first copy, so
  // they reach the live agent through a ref instead.
  const live = useRef({ agent, copilotkit });
  live.current = { agent, copilotkit };

  function say(content: string) {
    const { agent, copilotkit } = live.current;
    agent.addMessage({ id: crypto.randomUUID(), role: "user", content });
    void copilotkit.runAgent({ agent });
  }

  // Human-in-the-loop: the agent pauses on the proposed lesson plan and this
  // card resumes it with the learner's decision.
  useInterrupt({
    render: ({ event, resolve }) => {
      const plan = parsePlanPayload(event.value);
      if (!plan) {
        console.error("[lesson] Unknown interrupt payload:", event.value);
        return (
          <div className="my-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            The agent paused with something this page does not understand.
            <button
              type="button"
              className="ml-2 underline"
              onClick={() => resolve({ approved: false })}
            >
              Dismiss
            </button>
          </div>
        );
      }
      return <PlanReview plan={plan} onDecide={(d) => resolve(d)} />;
    },
  });

  // Generative UI: the agent's backend `presentQuestion` tool returns the
  // public half of a question and this renders it as the quiz widget.
  useRenderTool({
    name: "presentQuestion",
    parameters: z.object({}),
    render: ({ status, result }) => {
      if (status !== "complete") {
        return <p className="my-2 text-sm text-gray-500">Preparing a question...</p>;
      }
      const parsed = parseQuestionResult(result);
      if (!parsed) {
        return <p className="my-2 text-sm text-red-700">Could not load the question.</p>;
      }
      if (parsed.kind === "complete") {
        return <p className="my-2 text-sm text-gray-500">All questions answered. Preparing your report...</p>;
      }
      if (parsed.kind === "error") {
        return <p className="my-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{parsed.message}</p>;
      }
      return <QuizWidget question={parsed.question} onNext={() => say("Next question, please.")} />;
    },
  });

  // End-of-lesson report card. The numbers come from recorded attempts.
  useRenderTool({
    name: "summarizeLesson",
    parameters: z.object({}),
    render: ({ status, result }) => {
      if (status !== "complete") {
        return <p className="my-2 text-sm text-gray-500">Adding up your results...</p>;
      }
      const summary = parseSummary(result);
      return summary ? <SummaryCard summary={summary} /> : <></>;
    },
  });

  // The plan tool pauses on an interrupt, so there is nothing to draw for
  // the tool call itself. Registering a renderer keeps the chat quiet.
  useRenderTool({
    name: "proposeLessonPlan",
    parameters: z.object({}).passthrough(),
    render: ({ status }) =>
      status === "complete" ? (
        <></>
      ) : (
        <p className="my-2 text-sm text-gray-500">Reading the document and drafting a plan...</p>
      ),
  });

  return (
    // Two columns on wide screens, stacked on narrow ones. The chat is part
    // of the page layout, so it can never cover the upload and plan panels.
    <main className="min-h-screen bg-slate-50 lg:grid lg:h-screen lg:grid-cols-[minmax(0,1fr)_30rem]">
      <div className="lg:overflow-y-auto">
        <Workspace />
      </div>
      <aside
        aria-label="Learning assistant"
        className="flex h-[80vh] flex-col border-t border-slate-200 bg-white lg:h-screen lg:border-l lg:border-t-0"
      >
        <p className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
          Learning assistant
        </p>
        <CopilotChat
          className="min-h-0 flex-1"
          labels={{
            initial:
              "Upload a PDF and I'll turn it into a lesson. I'll propose a plan first and wait for your approval.",
          }}
        />
      </aside>
    </main>
  );
}

function Workspace() {
  const { state, setState } = useCoAgent<AgentState>({ name: "default", initialState: {} });
  const { agent } = useAgent();
  const { copilotkit } = useCopilotKit();

  const inputRef = useRef<HTMLInputElement>(null);
  const [doc, setDoc] = useState<UploadedDocument | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const plan = state?.lessonPlan;
  const planId = plan?.id;

  // Remember the approved plan. If the chat thread is ever lost (the agent
  // server restarted, say), the lesson can still be resumed from Postgres.
  const [saved, setSaved] = useState<{ plan: NonNullable<AgentState["lessonPlan"]>; document: UploadedDocument | null } | null>(null);
  useEffect(() => {
    if (planId) {
      window.localStorage.setItem(PLAN_KEY, planId);
      setSaved(null);
      return;
    }
    const savedId = window.localStorage.getItem(PLAN_KEY);
    if (!savedId) return;
    // Give the thread a moment to restore itself before offering a resume.
    const timer = window.setTimeout(async () => {
      try {
        const data = await fetch(`/api/plans?planId=${savedId}`).then((r) => r.json());
        if (data.ok) setSaved({ plan: data.plan, document: data.document });
      } catch {
        // No resume offer; uploading again still works.
      }
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [planId]);

  async function resume() {
    if (!saved) return;
    const next = { documentId: saved.plan.documentId, lessonPlan: saved.plan };
    if (saved.document) setDoc(saved.document);
    setState((prev) => ({ ...(prev ?? {}), ...next }));
    agent.setState({ ...(agent.state ?? {}), ...next });
    agent.addMessage({ id: crypto.randomUUID(), role: "user", content: "Next question, please." });
    await copilotkit.runAgent({ agent });
  }

  // The plan doubles as the lesson's todo list. Progress is read from the
  // server (counted from recorded answers), never tracked in the browser.
  const [progress, setProgress] = useState<Record<string, { questions: number; solved: number }>>({});
  useEffect(() => {
    if (!planId) {
      setProgress({});
      return;
    }
    let cancelled = false;
    async function refresh() {
      try {
        const res = await fetch(`/api/progress?planId=${planId}`);
        const data = await res.json();
        if (cancelled || !data.ok) return;
        const next: Record<string, { questions: number; solved: number }> = {};
        for (const o of data.objectives) next[o.objectiveId] = o;
        setProgress(next);
      } catch {
        // Progress is a nicety; the lesson itself does not depend on it.
      }
    }
    void refresh();
    window.addEventListener(PROGRESS_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(PROGRESS_EVENT, refresh);
    };
  }, [planId]);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/documents", { method: "POST", body });
      const data = await res.json();
      if (!data.ok) {
        setError(data.error ?? "Upload failed.");
        return;
      }
      const uploaded = data.document as UploadedDocument;
      setDoc(uploaded);
      // Hand off to the agent. The document id travels in shared state, not
      // in the chat text, so the model never has to copy an id correctly and
      // the document itself never passes through the conversation.
      setState((prev) => ({ ...(prev ?? {}), documentId: uploaded.id, lessonPlan: undefined }));
      agent.setState({ ...(agent.state ?? {}), documentId: uploaded.id, lessonPlan: undefined });
      agent.addMessage({
        id: crypto.randomUUID(),
        role: "user",
        content: `I uploaded "${uploaded.filename}". Please propose a lesson plan.`,
      });
      await copilotkit.runAgent({ agent });
    } catch (err) {
      console.error("[lesson] upload failed:", err);
      setError("Upload failed. Is the server running?");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-slate-900">PDF to lesson</h1>
        {(plan || doc || saved) && (
          <button
            type="button"
            onClick={startNewLesson}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700"
          >
            Start over
          </button>
        )}
      </div>
      <p className="mt-1 text-sm text-slate-600">
        Upload a document. The agent proposes a plan, you approve it, then it
        quizzes you one objective at a time.
      </p>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">1. Source document</h2>
        <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white">
          {busy ? "Uploading..." : doc ? "Upload a different PDF" : "Upload PDF"}
          <input
            ref={inputRef}
            data-testid="pdf-input"
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
            }}
          />
        </label>
        {doc && (
          <p data-testid="doc-summary" className="mt-3 text-sm text-slate-700">
            <strong>{doc.filename}</strong> · {doc.pageCount} pages ·{" "}
            {doc.charCount.toLocaleString()} characters of text
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
      </section>

      <section className="mt-4 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">2. Lesson plan</h2>
        {plan ? (
          <div data-testid="approved-plan">
            <p className="mt-2 text-sm font-medium text-slate-900">{plan.title}</p>
            <ol className="mt-3 flex flex-col gap-2">
              {plan.objectives.map((o, i) => {
                const p = progress[o.id];
                const done = !!p && p.questions > 0 && p.solved === p.questions;
                const started = !!p && p.questions > 0;
                return (
                  <li
                    key={o.id}
                    data-testid="plan-objective"
                    data-done={done}
                    className="flex items-start gap-3 text-sm"
                  >
                    <span
                      aria-hidden
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs ${
                        done
                          ? "border-green-600 bg-green-600 text-white"
                          : "border-slate-300 text-slate-500"
                      }`}
                    >
                      {done ? "✓" : i + 1}
                    </span>
                    <span>
                      <span className={`font-medium ${done ? "text-slate-500 line-through" : "text-slate-900"}`}>
                        {o.title}
                      </span>
                      <span className="ml-2 text-xs text-slate-500">{o.difficulty}</span>
                      {started && (
                        <span className="ml-2 text-xs text-slate-500">
                          {done ? "done" : `${p.solved} of ${p.questions} answered`}
                        </span>
                      )}
                      <span className="block text-slate-600">{o.summary}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : saved ? (
          <div data-testid="resume-offer" className="mt-2 text-sm text-slate-700">
            <p>
              You have a lesson in progress: <strong>{saved.plan.title}</strong>
              {saved.document ? ` (${saved.document.filename})` : ""}.
            </p>
            <button
              type="button"
              onClick={() => void resume()}
              className="mt-3 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white"
            >
              Resume lesson
            </button>
          </div>
        ) : (
          <p className="mt-2 text-sm text-slate-500">
            No approved plan yet. The proposed plan appears in the chat for
            your review.
          </p>
        )}
      </section>
    </div>
  );
}

const PublicQuestionSchema = z.object({
  id: z.string(),
  stem: z.string(),
  choices: z.array(z.object({ id: z.string(), text: z.string() })).min(2),
  objectiveTitle: z.string(),
  objectiveNumber: z.number(),
  objectiveCount: z.number(),
  questionNumber: z.number(),
  questionCount: z.number(),
});

const QuestionResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("question"), question: PublicQuestionSchema }),
  z.object({ kind: z.literal("complete"), message: z.string() }),
  z.object({ kind: z.literal("error"), message: z.string() }),
]);

const SummarySchema = z.object({
  kind: z.literal("summary"),
  title: z.string(),
  totals: z.object({
    questions: z.number(),
    solved: z.number(),
    firstTryCorrect: z.number(),
    wrongAttempts: z.number(),
  }),
  byObjective: z.array(
    z.object({
      objective: z.string(),
      difficulty: z.string(),
      questions: z.number(),
      solved: z.number(),
      firstTryCorrect: z.number(),
      wrongAttempts: z.number(),
    }),
  ),
});
type Summary = z.infer<typeof SummarySchema>;

/** Tool results arrive as JSON strings. Parse and validate in one place. */
function parseJson<T>(schema: z.ZodType<T>, result: unknown): T | null {
  try {
    const raw = typeof result === "string" ? JSON.parse(result) : result;
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
const parseQuestionResult = (r: unknown) => parseJson(QuestionResultSchema, r);
const parseSummary = (r: unknown) => parseJson(SummarySchema, r);

function SummaryCard({ summary }: { summary: Summary }) {
  const { totals } = summary;
  return (
    <div data-testid="summary-card" className="my-2 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-indigo-600">Lesson report</p>
      <p className="mt-1 text-sm font-semibold text-gray-900">{summary.title}</p>
      <p className="mt-2 text-sm text-gray-700">
        {totals.solved} of {totals.questions} questions completed
      </p>
      <p className="mt-1 text-xs text-gray-500">
        Retries are not counted against you. They only show where a second look may help.
      </p>
      <ul className="mt-3 flex flex-col gap-1">
        {summary.byObjective.map((o) => (
          <li key={o.objective} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-gray-800">{o.objective}</span>
            <span className="shrink-0 text-xs text-gray-500">
              {o.solved}/{o.questions} done
              {o.wrongAttempts > 0 ? ` · ${o.wrongAttempts} ${o.wrongAttempts === 1 ? "retry" : "retries"}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
