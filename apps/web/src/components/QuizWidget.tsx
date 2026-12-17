"use client";

import { useState } from "react";

export type PublicQuestion = {
  id: string;
  objective: string;
  stem: string;
  choices: { id: string; text: string }[];
};

type Feedback =
  | { kind: "none" }
  | { kind: "correct"; choiceId: string; explanation: string }
  | { kind: "incorrect"; choiceId: string; hint: string }
  | { kind: "error"; message: string };

/**
 * Multiple-choice widget rendered inside the chat by the agent's
 * `presentQuestion` tool call.
 *
 * It receives only the public half of the question. Submitting posts the
 * selection to /api/grade, where code compares it to the answer key. The
 * agent's graph is not paused while this is on screen, so the chat stays
 * free for hint requests.
 */
export function QuizWidget({ question }: { question: PublicQuestion }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({ kind: "none" });

  const done = feedback.kind === "correct";

  async function submit() {
    if (!selected || submitting || done) return;
    setSubmitting(true);
    const attempt = attempts + 1;
    try {
      const res = await fetch("/api/grade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          questionId: question.id,
          choiceId: selected,
          attempt,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFeedback({ kind: "error", message: data.error ?? "Grading failed." });
      } else if (data.correct) {
        setFeedback({
          kind: "correct",
          choiceId: selected,
          explanation: data.explanation,
        });
      } else {
        setFeedback({ kind: "incorrect", choiceId: selected, hint: data.hint });
      }
      setAttempts(attempt);
    } catch {
      setFeedback({ kind: "error", message: "Could not reach the grader." });
    } finally {
      setSubmitting(false);
    }
  }

  function choiceClass(id: string) {
    const base =
      "flex items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors";
    if (feedback.kind === "correct" && feedback.choiceId === id) {
      return `${base} border-green-500 bg-green-50 text-green-900`;
    }
    if (feedback.kind === "incorrect" && feedback.choiceId === id) {
      return `${base} border-red-500 bg-red-50 text-red-900`;
    }
    if (selected === id) return `${base} border-indigo-500 bg-indigo-50`;
    return `${base} border-gray-200 bg-white hover:bg-gray-50`;
  }

  return (
    <div
      data-testid="quiz-widget"
      className="my-2 rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
    >
      <p className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-500">
        {question.objective}
      </p>
      <p className="mb-3 text-sm font-semibold text-gray-900">{question.stem}</p>

      <fieldset className="flex flex-col gap-2" disabled={done}>
        <legend className="sr-only">Choose one answer</legend>
        {question.choices.map((c) => (
          <label key={c.id} className={choiceClass(c.id)}>
            <input
              type="radio"
              name={`q-${question.id}`}
              value={c.id}
              checked={selected === c.id}
              onChange={() => {
                setSelected(c.id);
                // A new pick clears the red state so a retry starts clean.
                if (feedback.kind === "incorrect") setFeedback({ kind: "none" });
              }}
            />
            <span>{c.text}</span>
          </label>
        ))}
      </fieldset>

      {feedback.kind === "correct" && (
        <p role="status" className="mt-3 rounded-lg bg-green-50 p-3 text-sm text-green-900">
          <strong>Correct.</strong> {feedback.explanation}
        </p>
      )}
      {feedback.kind === "incorrect" && (
        <p role="status" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-900">
          <strong>Not quite.</strong> Hint: {feedback.hint}
        </p>
      )}
      {feedback.kind === "error" && (
        <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {feedback.message}
        </p>
      )}

      {!done && (
        <button
          type="button"
          onClick={submit}
          disabled={!selected || submitting}
          className="mt-3 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {submitting ? "Checking..." : attempts > 0 ? "Try again" : "Submit answer"}
        </button>
      )}
    </div>
  );
}
