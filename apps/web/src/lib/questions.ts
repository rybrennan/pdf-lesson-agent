/**
 * Server-only grading.
 *
 * Grading is plain code. No model is involved, and the answer key never
 * leaves the server except as a correct/incorrect verdict.
 */
import "server-only";
import { getQuestion, recordAttempt } from "@lesson/db";

export type GradeResult =
  | { ok: true; correct: true; explanation: string; sourceQuote: string; attempt: number }
  | { ok: true; correct: false; hint: string; attempt: number }
  | { ok: false; error: string };

export async function grade(
  questionId: string,
  choiceId: string,
): Promise<GradeResult> {
  const q = await getQuestion(questionId).catch(() => null);
  if (!q) return { ok: false, error: "Unknown question." };
  if (!q.choices.some((c) => c.id === choiceId)) {
    return { ok: false, error: "Unknown choice." };
  }

  const correct = choiceId === q.correctChoiceId;
  // The attempt number is counted in the database, not supplied by the
  // browser, so a client cannot ask for a stronger hint than it has earned.
  const attempt = await recordAttempt(q.id, choiceId, correct);

  if (correct) {
    return {
      ok: true,
      correct: true,
      explanation: q.explanation,
      sourceQuote: q.sourceQuote,
      attempt,
    };
  }
  const hint = q.hints[Math.min(attempt, q.hints.length) - 1] ?? "Try again.";
  return { ok: true, correct: false, hint, attempt };
}
