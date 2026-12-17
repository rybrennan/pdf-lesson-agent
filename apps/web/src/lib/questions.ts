/**
 * Server-only question bank access and grading.
 *
 * Grading is plain code. No model is involved, and the answer key never
 * leaves this module except as a correct/incorrect verdict.
 */
import "server-only";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type Question = {
  id: string;
  choices: { id: string; text: string }[];
  correctChoiceId: string;
  explanation: string;
  hints: string[];
};

export type GradeResult =
  | { ok: true; correct: true; explanation: string }
  | { ok: true; correct: false; hint: string }
  | { ok: false; error: string };

const BANK_PATH =
  process.env.QUESTION_BANK_PATH ??
  resolve(process.cwd(), "../../data/questions.json");

function loadQuestions(): Question[] {
  return JSON.parse(readFileSync(BANK_PATH, "utf8")) as Question[];
}

/**
 * @param attempt 1 for the first wrong answer, 2 for the second, and so on.
 *   Picks a progressively stronger hint and stays on the last one.
 */
export function grade(
  questionId: string,
  choiceId: string,
  attempt: number,
): GradeResult {
  const q = loadQuestions().find((x) => x.id === questionId);
  if (!q) return { ok: false, error: "Unknown question." };
  if (!q.choices.some((c) => c.id === choiceId)) {
    return { ok: false, error: "Unknown choice." };
  }
  if (choiceId === q.correctChoiceId) {
    return { ok: true, correct: true, explanation: q.explanation };
  }
  const i = Math.min(Math.max(attempt, 1), q.hints.length) - 1;
  return { ok: true, correct: false, hint: q.hints[i] ?? "Try again." };
}
