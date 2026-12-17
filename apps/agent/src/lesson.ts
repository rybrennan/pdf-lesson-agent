/**
 * Lesson progression: which question is next, and generating an
 * objective's questions the first time they are needed.
 *
 * Progress is derived from the attempts table every time. Nothing about
 * "where the learner is" is kept in model memory or trusted from the client.
 */
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  getDocument,
  getQuestionsForObjective,
  getSolvedQuestionIds,
  insertQuestions,
  type LessonPlanRow,
  type PublicQuestion,
  type QuestionRow,
} from "@lesson/db";
import { generateQuestions } from "./quiz";

export type NextQuestionResult =
  | { kind: "question"; question: PublicQuestion }
  | { kind: "complete"; message: string }
  | { kind: "error"; message: string };

/**
 * The first unsolved question that already exists, or null. Never calls
 * the model, so it is cheap enough to run on every chat turn.
 */
export async function currentQuestion(
  plan: LessonPlanRow,
): Promise<QuestionRow | null> {
  const solved = await getSolvedQuestionIds(plan.id);
  for (const objective of plan.objectives) {
    const questions = await getQuestionsForObjective(plan.id, objective.id);
    if (questions.length === 0) return null; // not generated yet
    const open = questions.find((q) => !solved.has(q.id));
    if (open) return open;
  }
  return null;
}

/**
 * Walk the objectives in order and return the first unsolved question,
 * generating and validating an objective's questions on first visit.
 */
export async function nextQuestion(
  plan: LessonPlanRow,
  model: BaseChatModel,
): Promise<NextQuestionResult> {
  const solved = await getSolvedQuestionIds(plan.id);

  for (const [i, objective] of plan.objectives.entries()) {
    let questions = await getQuestionsForObjective(plan.id, objective.id);

    if (questions.length === 0) {
      const doc = await getDocument(plan.documentId);
      if (!doc) return { kind: "error", message: "The source document is missing." };
      const generated = await generateQuestions({
        model,
        documentText: doc.content,
        objective,
      });
      if (!generated.ok) {
        return {
          kind: "error",
          message: `Could not write valid questions for "${objective.title}" after ${generated.attempts} attempts. ${generated.problems.join(" ")}`,
        };
      }
      questions = await insertQuestions(plan.id, objective.id, generated.questions);
    }

    const index = questions.findIndex((q) => !solved.has(q.id));
    if (index !== -1) {
      const q = questions[index];
      return {
        kind: "question",
        question: {
          id: q.id,
          stem: q.stem,
          choices: q.choices,
          objectiveTitle: objective.title,
          objectiveNumber: i + 1,
          objectiveCount: plan.objectives.length,
          questionNumber: index + 1,
          questionCount: questions.length,
        },
      };
    }
  }

  return {
    kind: "complete",
    message:
      "Every question in the lesson has been answered correctly. Call summarizeLesson now.",
  };
}
