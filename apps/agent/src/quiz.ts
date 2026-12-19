/**
 * Question generation for one learning objective.
 *
 * Same shape as plan drafting: the model proposes, code validates, bad
 * drafts are rejected and retried with the reasons fed back.
 */
import { z } from "zod";
import { withRateLimitRetry } from "./retry";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { NewQuestion, Objective } from "@lesson/db";
import { findLeak, isGrounded, normalize } from "./grounding";
import { MAX_DOC_CHARS } from "./plan";

export const QUESTIONS_PER_OBJECTIVE = 2;
export const CHOICES_PER_QUESTION = 4;
export const HINTS_PER_QUESTION = 3;
export const MAX_ATTEMPTS = 3;
const CHOICE_IDS = ["a", "b", "c", "d"];

export const DraftQuestionsSchema = z.object({
  questions: z.array(
    z.object({
      stem: z.string().describe("The question. Must not contain the answer."),
      choices: z
        .array(z.string())
        .describe(`Exactly ${CHOICES_PER_QUESTION} answer choices, similar in length and style`),
      correctIndex: z
        .number()
        .int()
        .describe("Zero-based index of the one correct choice"),
      sourceQuote: z
        .string()
        .describe(
          "A passage copied word for word from the document that proves the correct choice. Do not paraphrase.",
        ),
      explanation: z
        .string()
        .describe("One or two sentences on why the correct choice is right"),
      hints: z
        .array(z.string())
        .describe(
          `Exactly ${HINTS_PER_QUESTION} hints, each stronger than the last: recall the concept, then point to the principle, then show how to reason. No hint may state the answer or reuse its wording.`,
        ),
    }),
  ),
});
export type DraftQuestions = z.infer<typeof DraftQuestionsSchema>;

/** Returns a list of problems. An empty list means the draft is acceptable. */
export function validateQuestions(
  draft: DraftQuestions,
  documentText: string,
): string[] {
  const problems: string[] = [];
  if (draft.questions.length !== QUESTIONS_PER_OBJECTIVE) {
    problems.push(
      `Expected exactly ${QUESTIONS_PER_OBJECTIVE} questions; got ${draft.questions.length}.`,
    );
  }
  const stems = new Set<string>();

  draft.questions.forEach((q, i) => {
    const label = `Question ${i + 1}`;
    const stem = normalize(q.stem);
    if (stem.length < 10) problems.push(`${label}: stem is too short.`);
    if (stems.has(stem)) problems.push(`${label}: duplicates another question.`);
    stems.add(stem);

    if (q.choices.length !== CHOICES_PER_QUESTION) {
      problems.push(
        `${label}: has ${q.choices.length} choices; it must have exactly ${CHOICES_PER_QUESTION}.`,
      );
      return;
    }
    const texts = q.choices.map(normalize);
    if (texts.some((t) => !t)) problems.push(`${label}: has an empty choice.`);
    if (new Set(texts).size !== texts.length) {
      problems.push(`${label}: has duplicate choices.`);
    }
    if (q.correctIndex < 0 || q.correctIndex >= q.choices.length) {
      problems.push(`${label}: correctIndex is out of range.`);
      return;
    }

    const asQuestion = {
      choices: q.choices.map((text, j) => ({ id: CHOICE_IDS[j], text })),
      correctChoiceId: CHOICE_IDS[q.correctIndex],
    };

    if (stem.includes(texts[q.correctIndex]) && texts[q.correctIndex].length > 3) {
      problems.push(`${label}: the stem contains the correct answer.`);
    }
    if (!isGrounded(q.sourceQuote, documentText)) {
      problems.push(
        `${label}: sourceQuote was not found word for word in the document. Copy an exact passage.`,
      );
    }
    if (!q.explanation.trim()) problems.push(`${label}: explanation is empty.`);

    if (q.hints.length !== HINTS_PER_QUESTION) {
      problems.push(
        `${label}: has ${q.hints.length} hints; it must have exactly ${HINTS_PER_QUESTION}.`,
      );
    }
    q.hints.forEach((hint, h) => {
      const leak = findLeak(hint, asQuestion);
      if (leak) {
        problems.push(
          `${label}, hint ${h + 1}: gives away the answer (${leak}). Rewrite it to teach the idea without the answer's wording.`,
        );
      }
    });
  });
  return problems;
}

/** A hint that cannot give anything away: it only points at the source. */
export function safeHint(objectiveTitle: string): string {
  return `Re-read the part of the document about "${objectiveTitle}" and compare each choice against it.`;
}

/**
 * The model sometimes writes one choice or one hint too many. That is
 * repairable without another model call: drop wrong choices from the end
 * until four are left, never the correct one, and keep the first hints.
 * Too few of either cannot be repaired here and still fails validation.
 */
export function trimExtras(draft: DraftQuestions): DraftQuestions {
  return {
    questions: draft.questions.map((q) => {
      let { choices, correctIndex } = q;
      const inRange = correctIndex >= 0 && correctIndex < choices.length;
      if (inRange && choices.length > CHOICES_PER_QUESTION) {
        const correct = choices[correctIndex];
        const kept = [...choices];
        for (let i = kept.length - 1; i >= 0 && kept.length > CHOICES_PER_QUESTION; i--) {
          if (i !== kept.indexOf(correct)) kept.splice(i, 1);
        }
        choices = kept;
        correctIndex = kept.indexOf(correct);
      }
      return { ...q, choices, correctIndex, hints: q.hints.slice(0, HINTS_PER_QUESTION) };
    }),
  };
}

/** Replace every hint that fails the leak check with a safe one. */
export function replaceLeakingHints(draft: DraftQuestions, objectiveTitle: string): DraftQuestions {
  return {
    questions: draft.questions.map((q) => {
      if (q.correctIndex < 0 || q.correctIndex >= q.choices.length) return q;
      const asQuestion = {
        choices: q.choices.map((text, j) => ({ id: CHOICE_IDS[j], text })),
        correctChoiceId: CHOICE_IDS[q.correctIndex],
      };
      return {
        ...q,
        hints: q.hints.map((h) => (findLeak(h, asQuestion) ? safeHint(objectiveTitle) : h)),
      };
    }),
  };
}

/** The questions that pass every check when judged one at a time. */
export function keepValidQuestions(draft: DraftQuestions, documentText: string): DraftQuestions {
  const seen = new Set<string>();
  return {
    questions: draft.questions.filter((q) => {
      const stem = normalize(q.stem);
      if (seen.has(stem)) return false;
      const problems = validateQuestions({ questions: [q] }, documentText).filter(
        (p) => !p.startsWith("Expected exactly"),
      );
      if (problems.length > 0) return false;
      seen.add(stem);
      return true;
    }),
  };
}

export type QuestionsResult =
  | { ok: true; questions: NewQuestion[]; attempts: number }
  | { ok: false; problems: string[]; attempts: number };

export async function generateQuestions(args: {
  model: BaseChatModel;
  documentText: string;
  objective: Objective;
}): Promise<QuestionsResult> {
  const text = args.documentText.slice(0, MAX_DOC_CHARS);
  const structured = args.model.withStructuredOutput(DraftQuestionsSchema);
  const { objective } = args;

  let problems: string[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const prompt = [
      `Write exactly ${QUESTIONS_PER_OBJECTIVE} multiple-choice questions for this learning objective.`,
      `Objective: ${objective.title} (${objective.difficulty}). ${objective.summary}`,
      `Rules:`,
      `- Every question must be answerable from the document text below and nothing else.`,
      `- Exactly ${CHOICES_PER_QUESTION} choices, exactly one correct. Wrong choices must be plausible and clearly wrong per the document.`,
      `- sourceQuote must be copied word for word from the document and must prove the correct choice.`,
      `- Exactly ${HINTS_PER_QUESTION} hints that get progressively stronger. A hint must never state the answer or reuse the distinctive words of the correct choice.`,
      `- Vary which position holds the correct choice.`,
      problems.length
        ? `Your previous draft was rejected for these reasons. Fix every one:\n- ${problems.join("\n- ")}`
        : "",
      `\n--- DOCUMENT TEXT ---\n${text}\n--- END DOCUMENT TEXT ---`,
    ]
      .filter(Boolean)
      .join("\n");

    let draft: DraftQuestions;
    try {
      draft = DraftQuestionsSchema.parse(await withRateLimitRetry(() => structured.invoke(prompt)));
    } catch (err) {
      problems = [
        `Output did not match the required schema: ${err instanceof Error ? err.message.slice(0, 200) : "unknown error"}`,
      ];
      continue;
    }

    draft = trimExtras(draft);
    problems = validateQuestions(draft, text);
    // Last attempt: a leaking hint is repairable without the model, so swap
    // it for a plain pointer back to the document rather than fail the
    // whole objective. Anything else (grounding, structure) still fails.
    if (problems.length > 0 && attempt === MAX_ATTEMPTS) {
      draft = replaceLeakingHints(draft, objective.title);
      problems = validateQuestions(draft, text);
    }
    // Still not clean: keep the questions that pass on their own. One
    // verified question beats two where one cannot be traced to the PDF.
    if (problems.length > 0 && attempt === MAX_ATTEMPTS) {
      const kept = keepValidQuestions(draft, text);
      if (kept.questions.length > 0) {
        draft = kept;
        problems = [];
      }
    }
    if (problems.length === 0) {
      return {
        ok: true,
        attempts: attempt,
        questions: draft.questions.map((q) => ({
          stem: q.stem.trim(),
          choices: q.choices.map((c, j) => ({ id: CHOICE_IDS[j], text: c.trim() })),
          correctChoiceId: CHOICE_IDS[q.correctIndex],
          explanation: q.explanation.trim(),
          hints: q.hints.map((h) => h.trim()),
          sourceQuote: q.sourceQuote.trim(),
        })),
      };
    }
  }
  return { ok: false, problems, attempts: MAX_ATTEMPTS };
}
