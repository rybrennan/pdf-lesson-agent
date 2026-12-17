"use client";

import { useState } from "react";
import { z } from "zod";

export const PlanPayloadSchema = z.object({
  action: z.literal("approve_plan"),
  planId: z.string(),
  filename: z.string(),
  title: z.string(),
  objectives: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      difficulty: z.enum(["beginner", "intermediate", "advanced"]),
      summary: z.string(),
      sourceQuote: z.string(),
    }),
  ),
});
export type PlanPayload = z.infer<typeof PlanPayloadSchema>;

/**
 * CopilotKit hands the LangGraph interrupt value over JSON-stringified
 * (observed on 1.93.0). This is the single place that normalizes and
 * validates it; components downstream only ever see a typed payload.
 */
export function parsePlanPayload(raw: unknown): PlanPayload | null {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    const parsed = PlanPayloadSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const BADGE: Record<PlanPayload["objectives"][number]["difficulty"], string> = {
  beginner: "bg-emerald-100 text-emerald-800",
  intermediate: "bg-amber-100 text-amber-800",
  advanced: "bg-rose-100 text-rose-800",
};

export type PlanDecision = { approved: boolean; feedback?: string };

/** The human-in-the-loop card: review the proposed plan, approve or ask for changes. */
export function PlanReview({
  plan,
  onDecide,
}: {
  plan: PlanPayload;
  onDecide: (decision: PlanDecision) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [sent, setSent] = useState(false);

  function decide(decision: PlanDecision) {
    if (sent) return;
    setSent(true);
    onDecide(decision);
  }

  return (
    <div
      data-testid="plan-review"
      className="my-2 rounded-xl border border-indigo-200 bg-white p-4 shadow-sm"
    >
      <p className="text-xs font-medium uppercase tracking-wide text-indigo-600">
        Proposed lesson plan · {plan.filename}
      </p>
      <p className="mb-3 mt-1 text-sm font-semibold text-gray-900">{plan.title}</p>
      <ol className="mb-3 flex flex-col gap-2">
        {plan.objectives.map((o, i) => (
          <li key={o.id} className="rounded-lg border border-gray-200 p-2 text-sm">
            <div className="flex items-start justify-between gap-2">
              <span className="font-medium text-gray-900">
                {i + 1}. {o.title}
              </span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${BADGE[o.difficulty]}`}>
                {o.difficulty}
              </span>
            </div>
            <p className="mt-1 text-gray-600">{o.summary}</p>
            <p className="mt-1 border-l-2 border-gray-200 pl-2 text-xs italic text-gray-500">
              From the PDF: “{o.sourceQuote}”
            </p>
          </li>
        ))}
      </ol>

      {asking ? (
        <div className="flex flex-col gap-2">
          <textarea
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            placeholder="What should change?"
            rows={2}
            className="rounded-lg border border-gray-300 p-2 text-sm"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={sent || !feedback.trim()}
              onClick={() => decide({ approved: false, feedback: feedback.trim() })}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
            >
              Send changes
            </button>
            <button
              type="button"
              disabled={sent}
              onClick={() => setAsking(false)}
              className="rounded-lg px-3 py-1.5 text-sm text-gray-600"
            >
              Back
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={sent}
            onClick={() => decide({ approved: true })}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          >
            Approve plan
          </button>
          <button
            type="button"
            disabled={sent}
            onClick={() => setAsking(true)}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 disabled:opacity-40"
          >
            Request changes
          </button>
        </div>
      )}
    </div>
  );
}
