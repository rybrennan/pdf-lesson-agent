"use client";

import { useEffect, useRef, useState } from "react";

export type PublicQuestion = {
  id: string;
  stem: string;
  choices: { id: string; text: string }[];
  objectiveTitle: string;
  objectiveNumber: number;
  objectiveCount: number;
  questionNumber: number;
  questionCount: number;
};

type Feedback =
  | { kind: "none" }
  | { kind: "correct"; choiceId: string; explanation: string; sourceQuote?: string }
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
/** Fired on window after every graded answer. */
export const PROGRESS_EVENT = "lesson:progress";

export function QuizWidget({
  question,
  onNext,
}: {
  question: PublicQuestion;
  /** Ask the agent for the next question. Shown once this one is solved. */
  onNext?: () => void;
}) {
  const [advanced, setAdvanced] = useState(false);
  // The last question of the last objective. The button then leads to the
  // report, so it says so.
  const isLast =
    question.objectiveNumber === question.objectiveCount &&
    question.questionNumber === question.questionCount;
  const rootRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({ kind: "none" });

  // A widget restored after a page reload starts blank. If the server says
  // this question is already solved, show it as done instead of asking again.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/grade?questionId=${question.id}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data.ok || !data.solved) return;
        setSelected(data.choiceId);
        setFeedback({
          kind: "correct",
          choiceId: data.choiceId,
          explanation: data.explanation,
          sourceQuote: data.sourceQuote,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [question.id]);

  const done = feedback.kind === "correct";

  async function submit() {
    if (!selected || submitting || done) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/grade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The server counts attempts itself; the browser only says what was picked.
        body: JSON.stringify({ questionId: question.id, choiceId: selected }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFeedback({ kind: "error", message: data.error ?? "Grading failed." });
      } else if (data.correct) {
        setFeedback({
          kind: "correct",
          choiceId: selected,
          explanation: data.explanation,
          sourceQuote: data.sourceQuote,
        });
      } else {
        setFeedback({ kind: "incorrect", choiceId: selected, hint: data.hint });
      }
      setAttempts((n) => n + 1);
      // Let the plan checklist on the page refresh its progress.
      window.dispatchEvent(new Event(PROGRESS_EVENT));
    } catch {
      setFeedback({ kind: "error", message: "Could not reach the grader." });
    } finally {
      setSubmitting(false);
    }
  }

  function choiceClass(id: string) {
    const base =
      "flex cursor-pointer items-center gap-3 rounded-lg border px-3.5 py-2.5 text-sm transition-colors";
    if (feedback.kind === "correct" && feedback.choiceId === id) {
      return `${base} border-green-500 bg-green-50 text-green-900`;
    }
    if (feedback.kind === "incorrect" && feedback.choiceId === id) {
      return `${base} border-red-500 bg-red-50 text-red-900`;
    }
    if (selected === id) return `${base} border-ink bg-black/[0.03] text-ink`;
    return `${base} border-hairline bg-white text-ink hover:bg-black/[0.03]`;
  }

  return (
    <div
      ref={rootRef}
      data-testid="quiz-widget"
      // `relative` keeps the visually hidden legend inside this card. Without
      // it that label sat outside the chat's scroll area and made the whole
      // page taller than the screen.
      className="relative my-2 rounded-2xl border border-hairline bg-white p-5"
    >
      {/* The same numbered circle and title as the current row of the plan. */}
      <div data-testid="quiz-objective" className="mb-3 flex items-start gap-3">
        <span
          aria-hidden
          className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-brand bg-white text-xs font-medium text-brand-dark"
        >
          {question.objectiveNumber}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink">{question.objectiveTitle}</p>
          <p className="text-xs text-muted">
            Objective {question.objectiveNumber} of {question.objectiveCount} · Question{" "}
            {question.questionNumber} of {question.questionCount}
          </p>
        </div>
      </div>
      <p className="mb-4 font-display text-[22px] leading-snug text-ink">{question.stem}</p>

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
          {feedback.sourceQuote && (
            <span className="mt-2 block border-l-2 border-green-300 pl-2 text-xs italic text-green-800">
              From the PDF: “{feedback.sourceQuote}”
            </span>
          )}
        </p>
      )}
      {done && onNext && (
        <button
          type="button"
          disabled={advanced}
          onClick={() => {
            setAdvanced(true);
            onNext();
            // If no new question shows up (the model call failed or was rate
            // limited), give the button back instead of leaving it stuck.
            window.setTimeout(() => {
              const all = document.querySelectorAll('[data-testid="quiz-widget"]');
              if (all[all.length - 1] === rootRef.current) setAdvanced(false);
            }, 25_000);
          }}
          className="mt-4 rounded-lg bg-brand px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-brand-dark disabled:opacity-40"
        >
          {advanced ? "Loading..." : isLast ? "See my results" : "Continue"}
        </button>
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
          className="mt-4 rounded-lg bg-brand px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-brand-dark disabled:opacity-40"
        >
          {submitting ? "Checking..." : attempts > 0 ? "Try again" : "Submit answer"}
        </button>
      )}
    </div>
  );
}
