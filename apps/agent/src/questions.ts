/**
 * Question bank access for the agent.
 *
 * Experiment stage: the bank is a JSON file at the repo root, read by both
 * the agent and the web server. It moves to Postgres once persistence lands.
 *
 * The agent only ever hands the PUBLIC half of a question to the UI. The
 * answer key, explanation and hints stay on the server side.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type Choice = { id: string; text: string };

export type Question = {
  id: string;
  objective: string;
  stem: string;
  choices: Choice[];
  correctChoiceId: string;
  explanation: string;
  hints: string[];
};

export type PublicQuestion = Pick<
  Question,
  "id" | "objective" | "stem" | "choices"
>;

const BANK_PATH =
  process.env.QUESTION_BANK_PATH ??
  resolve(process.cwd(), "../../data/questions.json");

export function loadQuestions(): Question[] {
  return JSON.parse(readFileSync(BANK_PATH, "utf8")) as Question[];
}

export function toPublic(q: Question): PublicQuestion {
  return { id: q.id, objective: q.objective, stem: q.stem, choices: q.choices };
}
