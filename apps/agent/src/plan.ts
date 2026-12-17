/**
 * Lesson-plan drafting: the model proposes, code validates, bad drafts are
 * rejected and retried with the reasons fed back.
 *
 * The validators are pure functions so they can be unit tested without a
 * model or a database.
 */
import { z } from "zod";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { Objective } from "@lesson/db";

export const MIN_OBJECTIVES = 3;
export const MAX_OBJECTIVES = 6;
export const MAX_ATTEMPTS = 3;
/** Keep prompts bounded. Longer documents are truncated, and we say so. */
export const MAX_DOC_CHARS = 120_000;

export const DraftPlanSchema = z.object({
  title: z.string().describe("Short title for the lesson"),
  objectives: z.array(
    z.object({
      title: z.string().describe("Learning objective, under 12 words"),
      difficulty: z.enum(["beginner", "intermediate", "advanced"]),
      summary: z
        .string()
        .describe("One sentence: what the learner will be able to do"),
      sourceQuote: z
        .string()
        .describe(
          "A passage copied word for word from the document that this objective is based on. 8 to 40 words. Do not paraphrase.",
        ),
    }),
  ),
});
export type DraftPlan = z.infer<typeof DraftPlanSchema>;

/** Collapse whitespace and unify quote marks so PDF line breaks don't cause false misses. */
export function normalize(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/­/g, "")
    .replace(/-\s*\n\s*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** True when the quote appears in the document, ignoring whitespace and case. */
export function isGrounded(quote: string, documentText: string): boolean {
  const q = normalize(quote);
  return q.length > 0 && normalize(documentText).includes(q);
}

/** Returns a list of problems. An empty list means the draft is acceptable. */
export function validateDraft(draft: DraftPlan, documentText: string): string[] {
  const problems: string[] = [];
  const n = draft.objectives.length;
  if (n < MIN_OBJECTIVES || n > MAX_OBJECTIVES) {
    problems.push(
      `Plan has ${n} objectives; it must have between ${MIN_OBJECTIVES} and ${MAX_OBJECTIVES}.`,
    );
  }
  if (!draft.title.trim()) problems.push("Plan title is empty.");

  const seen = new Set<string>();
  draft.objectives.forEach((o, i) => {
    const label = `Objective ${i + 1} ("${o.title}")`;
    const key = normalize(o.title);
    if (!key) problems.push(`Objective ${i + 1} has an empty title.`);
    if (seen.has(key)) problems.push(`${label} duplicates an earlier objective.`);
    seen.add(key);
    const words = o.sourceQuote.trim().split(/\s+/).filter(Boolean).length;
    if (words < 5) {
      problems.push(`${label}: sourceQuote is too short to be evidence.`);
    } else if (!isGrounded(o.sourceQuote, documentText)) {
      problems.push(
        `${label}: sourceQuote was not found word for word in the document. Copy an exact passage.`,
      );
    }
  });
  return problems;
}

export type DraftResult =
  | { ok: true; title: string; objectives: Objective[]; attempts: number }
  | { ok: false; problems: string[]; attempts: number };

export async function draftLessonPlan(args: {
  model: BaseChatModel;
  documentText: string;
  filename: string;
  /** What the learner asked to change about a previous draft, if anything. */
  feedback?: string;
}): Promise<DraftResult> {
  const truncated = args.documentText.length > MAX_DOC_CHARS;
  const text = truncated
    ? args.documentText.slice(0, MAX_DOC_CHARS)
    : args.documentText;
  const structured = args.model.withStructuredOutput(DraftPlanSchema);

  let problems: string[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const prompt = [
      `You are designing a short lesson from the document "${args.filename}".`,
      `Propose between ${MIN_OBJECTIVES} and ${MAX_OBJECTIVES} learning objectives, ordered from foundational to advanced.`,
      `Every objective must be supported by the document. For each one, copy a sourceQuote word for word from the document text below. Do not paraphrase the quote.`,
      args.feedback
        ? `The learner reviewed an earlier plan and asked for this change: ${args.feedback}`
        : "",
      problems.length
        ? `Your previous draft was rejected for these reasons. Fix every one:\n- ${problems.join("\n- ")}`
        : "",
      truncated
        ? `Note: the document was truncated to its first ${MAX_DOC_CHARS} characters.`
        : "",
      `\n--- DOCUMENT TEXT ---\n${text}\n--- END DOCUMENT TEXT ---`,
    ]
      .filter(Boolean)
      .join("\n");

    let draft: DraftPlan;
    try {
      draft = DraftPlanSchema.parse(await structured.invoke(prompt));
    } catch (err) {
      problems = [
        `Output did not match the required schema: ${err instanceof Error ? err.message.slice(0, 200) : "unknown error"}`,
      ];
      continue;
    }

    problems = validateDraft(draft, text);
    if (problems.length === 0) {
      return {
        ok: true,
        attempts: attempt,
        title: draft.title.trim(),
        objectives: draft.objectives.map((o, i) => ({
          id: `obj-${i + 1}`,
          title: o.title.trim(),
          difficulty: o.difficulty,
          summary: o.summary.trim(),
          sourceQuote: o.sourceQuote.trim(),
        })),
      };
    }
  }
  return { ok: false, problems, attempts: MAX_ATTEMPTS };
}
