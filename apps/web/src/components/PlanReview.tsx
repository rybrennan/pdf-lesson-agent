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

/** Difficulty tag colours, shared with the plan todo list on the page. */
export const BADGE: Record<PlanPayload["objectives"][number]["difficulty"], string> = {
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
      className="my-2 rounded-2xl border border-hairline bg-white p-5"
    >
      <p className="text-[11px] font-medium uppercase leading-relaxed tracking-[0.08em] text-muted">
        <span aria-hidden className="text-brand">✦</span> Proposed lesson plan · {plan.filename}
      </p>
      <p className="mb-4 mt-2 font-display text-2xl leading-tight text-ink">{plan.title}</p>
      <ol className="mb-3 flex flex-col gap-2">
        {plan.objectives.map((o, i) => (
          <li key={o.id} className="rounded-xl border border-hairline p-3 text-sm">
            <div className="flex items-start justify-between gap-2">
              <span className="font-medium text-ink">
                {i + 1}. {o.title}
              </span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${BADGE[o.difficulty]}`}>
                {o.difficulty}
              </span>
            </div>
            <p className="mt-1 text-muted">{o.summary}</p>
            <p className="mt-1 border-l-2 border-brand/40 pl-2 text-xs italic text-muted">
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
            className="rounded-lg border border-hairline p-2.5 text-sm outline-none focus:border-brand"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={sent || !feedback.trim()}
              onClick={() => decide({ approved: false, feedback: feedback.trim() })}
              className="rounded-lg bg-brand px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-brand-dark disabled:opacity-40"
            >
              Send changes
            </button>
            <button
              type="button"
              disabled={sent}
              onClick={() => setAsking(false)}
              className="rounded-lg px-3 py-1.5 text-sm text-muted hover:text-ink"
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
            className="rounded-lg bg-brand px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-brand-dark disabled:opacity-40"
          >
            Approve plan
          </button>
          <button
            type="button"
            disabled={sent}
            onClick={() => setAsking(true)}
            className="rounded-lg border border-hairline bg-white px-3.5 py-1.5 text-sm text-ink transition-colors hover:bg-black/[0.03] disabled:opacity-40"
          >
            Request changes
          </button>
        </div>
      )}
    </div>
  );
}
