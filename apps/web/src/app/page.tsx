"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { useCoAgent } from "@copilotkit/react-core";
import { CopilotChat } from "@copilotkit/react-ui";
import {
  useAgent,
  useCopilotKit,
  useInterrupt,
  useRenderTool,
} from "@copilotkit/react-core/v2";
import { PROGRESS_EVENT, QuizWidget } from "@/components/QuizWidget";
import { PLAN_KEY, restartChat, startNewLesson } from "@/components/Providers";
import { BADGE, PlanReview, parsePlanPayload } from "@/components/PlanReview";
import { pickPdf } from "@/lib/dropFile";
import { planStatuses, statusLabel } from "@/lib/planProgress";

type Objective = {
  id: string;
  title: string;
  difficulty: "beginner" | "intermediate" | "advanced";
  summary: string;
};

/** The slice of agent state this page reads. Mirrors the agent's annotation. */
type AgentState = {
  /** Set by the upload panel; the plan tool reads it from state. */
  documentId?: string;
  lessonPlan?: {
    id: string;
    documentId?: string;
    title: string;
    objectives: Objective[];
    status?: string;
  };
};

type UploadedDocument = {
  id: string;
  filename: string;
  pageCount: number;
  charCount: number;
};

/** How long a step may run before the page offers a way out. */
const STUCK_AFTER_MS = 30_000;

/**
 * A step that is still running. A run can be stopped or lost before it
 * finishes, and then this line would sit here forever. So after a while it
 * offers to restart the chat. The approved plan and all answers are in
 * Postgres and the lesson resumes from there.
 */
function Waiting({ label }: { label: string }) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setStuck(true), STUCK_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="my-2 text-sm text-muted">
      <p>{label}</p>
      {stuck && (
        <p data-testid="stuck-offer" className="mt-2 rounded-lg bg-amber-50 p-3 text-amber-900">
          This is taking longer than it should.{" "}
          <button type="button" className="font-medium underline" onClick={restartChat}>
            Restart the chat
          </button>
          . Your lesson is saved and you can resume it.
        </p>
      )}
    </div>
  );
}

/**
 * Whether the plan review card is on screen. While the agent is paused on
 * that card the plan step has not finished, so its "drafting" line would
 * stay up and then offer a restart even though nothing is stuck. The card
 * raises this flag and the drafting line hides while it is up.
 */
const reviewOpen = {
  count: 0,
  listeners: new Set<() => void>(),
  set(delta: number) {
    this.count += delta;
    this.listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    reviewOpen.listeners.add(l);
    return () => void reviewOpen.listeners.delete(l);
  },
};

function ReviewOpen({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    reviewOpen.set(1);
    return () => reviewOpen.set(-1);
  }, []);
  return <>{children}</>;
}

function DraftingPlan() {
  const open = useSyncExternalStore(
    reviewOpen.subscribe,
    () => reviewOpen.count > 0,
    () => false,
  );
  return open ? null : <Waiting label="Reading the document and drafting a plan..." />;
}

export default function LessonPage() {
  const { agent } = useAgent();
  const { copilotkit } = useCopilotKit();

  // `useAgent` hands back a provisional agent until the runtime has synced.
  // Tool renderers are registered once and would keep that first copy, so
  // they reach the live agent through a ref instead.
  const live = useRef({ agent, copilotkit });
  useEffect(() => {
    live.current = { agent, copilotkit };
  });

  function say(content: string) {
    const { agent, copilotkit } = live.current;
    agent.addMessage({ id: crypto.randomUUID(), role: "user", content });
    void copilotkit.runAgent({ agent });
  }

  // Human-in-the-loop: the agent pauses on the proposed lesson plan and this
  // card resumes it with the learner's decision.
  useInterrupt({
    render: ({ event, resolve }) => {
      const plan = parsePlanPayload(event.value);
      if (!plan) {
        console.error("[lesson] Unknown interrupt payload:", event.value);
        return (
          <div className="my-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            The agent paused with something this page does not understand.
            <button
              type="button"
              className="ml-2 underline"
              onClick={() => resolve({ approved: false })}
            >
              Dismiss
            </button>
          </div>
        );
      }
      return (
        <ReviewOpen>
          <PlanReview plan={plan} onDecide={(d) => resolve(d)} />
        </ReviewOpen>
      );
    },
  });

  // Generative UI: the agent's backend `presentQuestion` tool returns the
  // public half of a question and this renders it as the quiz widget.
  useRenderTool({
    name: "presentQuestion",
    parameters: z.object({}),
    render: ({ status, result }) => {
      if (status !== "complete") {
        return <Waiting label="Preparing a question..." />;
      }
      const parsed = parseQuestionResult(result);
      if (!parsed) {
        return <p className="my-2 text-sm text-red-700">Could not load the question.</p>;
      }
      if (parsed.kind === "complete") {
        return <p className="my-2 text-sm text-muted">All questions answered. Preparing your report...</p>;
      }
      if (parsed.kind === "error") {
        return <p className="my-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{parsed.message}</p>;
      }
      const q = parsed.question;
      const isLast = q.objectiveNumber === q.objectiveCount && q.questionNumber === q.questionCount;
      return (
        <QuizWidget
          question={q}
          onNext={() => say(isLast ? "Show my results." : "Next question, please.")}
        />
      );
    },
  });

  // End-of-lesson report card. The numbers come from recorded attempts.
  useRenderTool({
    name: "summarizeLesson",
    parameters: z.object({}),
    render: ({ status, result }) => {
      if (status !== "complete") {
        return <Waiting label="Adding up your results..." />;
      }
      const summary = parseSummary(result);
      return summary ? <SummaryCard summary={summary} /> : <></>;
    },
  });

  // The plan tool pauses on an interrupt, so there is nothing to draw for
  // the tool call itself. Registering a renderer keeps the chat quiet.
  useRenderTool({
    name: "proposeLessonPlan",
    parameters: z.object({}).passthrough(),
    render: ({ status }) =>
      status === "complete" ? (
        <></>
      ) : (
        <DraftingPlan />
      ),
  });

  return (
    // Two columns on wide screens, stacked on narrow ones. The chat is part
    // of the page layout, so it can never cover the upload and plan panels.
    // On wide screens the one grid row is capped at the screen height, so
    // each column scrolls inside itself and the page as a whole never does.
    // Without that cap the chat scrolling to a new message dragged the whole
    // page up with it.
    <main className="min-h-screen bg-page lg:grid lg:h-screen lg:grid-cols-[minmax(0,1fr)_var(--chat-w,30rem)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
      <div className="dot-grid lg:overflow-y-auto">
        <Workspace />
      </div>
      <aside
        aria-label="Learning assistant"
        className="relative flex h-[80vh] flex-col border-t border-hairline bg-white lg:h-screen lg:border-l lg:border-t-0"
      >
        <ChatResizeHandle />
        <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted border-b border-hairline px-5 py-3.5">
          <span aria-hidden className="text-brand">✦</span>
          Learning assistant
        </p>
        <CopilotChat
          className="min-h-0 flex-1"
          labels={{
            initial:
              "Upload a PDF and I'll turn it into a lesson. I'll propose a plan first and wait for your approval.",
          }}
        />
      </aside>
    </main>
  );
}

const CHAT_WIDTH_KEY = "lesson:chatWidth";
const CHAT_MIN = 360;
const LEFT_MIN = 420;

/**
 * The line between the two columns. Drag it to trade width between the
 * lesson and the chat. The width is a CSS variable on <main>, so dragging
 * re-renders nothing. It is saved so a reload keeps it.
 */
function ChatResizeHandle() {
  const ref = useRef<HTMLDivElement>(null);

  const apply = (px: number, save = true) => {
    const main = ref.current?.closest("main");
    if (!main) return;
    const max = Math.max(CHAT_MIN, window.innerWidth - LEFT_MIN);
    const width = Math.round(Math.min(max, Math.max(CHAT_MIN, px)));
    main.style.setProperty("--chat-w", `${width}px`);
    ref.current?.setAttribute("aria-valuenow", String(width));
    if (save) localStorage.setItem(CHAT_WIDTH_KEY, String(width));
  };
  const current = () => ref.current?.parentElement?.getBoundingClientRect().width ?? 480;

  useEffect(() => {
    const saved = Number(localStorage.getItem(CHAT_WIDTH_KEY));
    if (saved > 0) apply(saved, false);
  }, []);

  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the chat panel"
      tabIndex={0}
      data-testid="chat-resize"
      title="Drag to resize"
      className="group absolute inset-y-0 -left-1.5 z-40 hidden w-3 cursor-col-resize touch-none lg:block"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) apply(window.innerWidth - e.clientX);
      }}
      onDoubleClick={() => {
        localStorage.removeItem(CHAT_WIDTH_KEY);
        ref.current?.closest("main")?.style.removeProperty("--chat-w");
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") apply(current() + 24);
        if (e.key === "ArrowRight") apply(current() - 24);
      }}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-brand opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100"
      />
    </div>
  );
}

function Workspace() {
  const { state, setState } = useCoAgent<AgentState>({ name: "default", initialState: {} });
  const { agent } = useAgent();
  const { copilotkit } = useCopilotKit();

  const inputRef = useRef<HTMLInputElement>(null);
  const [doc, setDoc] = useState<UploadedDocument | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Shared state can blink empty for a moment while a run starts. Keep
  // showing the last plan through that, so the todo list does not vanish
  // and come back on every question. A new upload clears it on purpose.
  const livePlan = state?.lessonPlan;
  const [lastPlan, setLastPlan] = useState<AgentState["lessonPlan"]>(undefined);
  if (livePlan && livePlan !== lastPlan) setLastPlan(livePlan);
  const plan = livePlan ?? lastPlan;
  const planId = plan?.id;

  // Remember the approved plan. If the chat thread is ever lost (the agent
  // server restarted, say), the lesson can still be resumed from Postgres.
  const [saved, setSaved] = useState<{ plan: NonNullable<AgentState["lessonPlan"]>; document: UploadedDocument | null } | null>(null);
  useEffect(() => {
    if (planId) {
      window.localStorage.setItem(PLAN_KEY, planId);
      return;
    }
    const savedId = window.localStorage.getItem(PLAN_KEY);
    if (!savedId) return;
    // Give the thread a moment to restore itself before offering a resume.
    const timer = window.setTimeout(async () => {
      try {
        const data = await fetch(`/api/plans?planId=${savedId}`).then((r) => r.json());
        if (data.ok) setSaved({ plan: data.plan, document: data.document });
      } catch {
        // No resume offer; uploading again still works.
      }
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [planId]);

  async function resume() {
    if (!saved) return;
    const next = { documentId: saved.plan.documentId, lessonPlan: saved.plan };
    if (saved.document) setDoc(saved.document);
    setState((prev) => ({ ...(prev ?? {}), ...next }));
    agent.setState({ ...(agent.state ?? {}), ...next });
    agent.addMessage({ id: crypto.randomUUID(), role: "user", content: "Next question, please." });
    await copilotkit.runAgent({ agent });
  }

  // The plan doubles as the lesson's todo list. Progress is read from the
  // server (counted from recorded answers), never tracked in the browser.
  const [progress, setProgress] = useState<Record<string, { questions: number; solved: number }>>({});
  useEffect(() => {
    if (!planId) return;
    let cancelled = false;
    async function refresh() {
      try {
        const res = await fetch(`/api/progress?planId=${planId}`);
        const data = await res.json();
        if (cancelled || !data.ok) return;
        const next: Record<string, { questions: number; solved: number }> = {};
        for (const o of data.objectives) next[o.objectiveId] = o;
        setProgress(next);
      } catch {
        // Progress is a nicety; the lesson itself does not depend on it.
      }
    }
    void refresh();
    window.addEventListener(PROGRESS_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(PROGRESS_EVENT, refresh);
    };
  }, [planId]);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/documents", { method: "POST", body });
      const data = await res.json();
      if (!data.ok) {
        setError(data.error ?? "Upload failed.");
        return;
      }
      const uploaded = data.document as UploadedDocument;
      setDoc(uploaded);
      // Hand off to the agent. The document id travels in shared state, not
      // in the chat text, so the model never has to copy an id correctly and
      // the document itself never passes through the conversation.
      setLastPlan(undefined);
      setState((prev) => ({ ...(prev ?? {}), documentId: uploaded.id, lessonPlan: undefined }));
      agent.setState({ ...(agent.state ?? {}), documentId: uploaded.id, lessonPlan: undefined });
      agent.addMessage({
        id: crypto.randomUUID(),
        role: "user",
        content: `I uploaded "${uploaded.filename}". Please propose a lesson plan.`,
      });
      await copilotkit.runAgent({ agent });
    } catch (err) {
      console.error("[lesson] upload failed:", err);
      setError("Upload failed. Is the server running?");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  // Drag and drop onto the drop zone in step 1. A file dropped anywhere
  // else is ignored, and the window listeners stop the browser from opening
  // it in place of the app.
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const block = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    const picked = pickPdf(Array.from(e.dataTransfer.files));
    if (!picked.ok) {
      setError(picked.error);
      return;
    }
    void upload(picked.file);
  }

  return (
    <div className="mx-auto max-w-2xl px-6 py-12">
      <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
        <span aria-hidden className="text-brand">✦</span>
        Learning agent
      </p>
      <div className="mt-2 flex items-center justify-between gap-4">
        <h1 className="font-display text-4xl font-medium leading-tight tracking-tight text-ink">
          PDF to <span className="text-brand">lesson</span>
        </h1>
        {/* Always shown. A reload can leave an old chat on the right with
          nothing on the left, and this is the way out of it. */}
        <button
          type="button"
          onClick={startNewLesson}
          className="rounded-lg border border-hairline bg-white px-3.5 py-1.5 text-sm text-ink transition-colors hover:bg-black/[0.03] disabled:opacity-40"
        >
          Start over
        </button>
      </div>
      <p className="mt-3 text-[15px] text-muted">
        Upload a document. The agent proposes a plan, you approve it, then it
        quizzes you one objective at a time.
      </p>

      <section className="mt-8 rounded-2xl border border-hairline bg-white p-6">
        <h2 className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
          <span aria-hidden className="text-brand">✦</span>
          Step 1 · Source document
        </h2>
        <div
          data-testid="drop-zone"
          data-dragging={dragging}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={onDrop}
          className={`mt-4 flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
            dragging ? "border-brand bg-teal-50" : "border-hairline bg-page"
          }`}
        >
          <p className="text-sm font-medium text-ink">
            {dragging ? "Drop the PDF to upload it" : doc ? "Drag and drop a different PDF here" : "Drag and drop a PDF here"}
          </p>
          <p className="text-xs text-muted">or</p>
          <label className="relative inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-dark">
            {busy ? "Uploading..." : "Choose a file"}
            <input
              ref={inputRef}
              data-testid="pdf-input"
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
              }}
            />
          </label>
        </div>
        {doc && (
          <p data-testid="doc-summary" className="mt-3 text-sm text-muted">
            <strong className="font-medium text-ink">{doc.filename}</strong> · {doc.pageCount} pages ·{" "}
            {doc.charCount.toLocaleString()} characters of text
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
      </section>

      <section className="mt-4 rounded-2xl border border-hairline bg-white p-6">
        <h2 className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
          <span aria-hidden className="text-brand">✦</span>
          Step 2 · Lesson plan
        </h2>
        {plan ? (
          <PlanTodoList plan={plan} progress={progress} />
        ) : saved ? (
          <div data-testid="resume-offer" className="mt-3 text-sm text-muted">
            <p>
              You have a lesson in progress: <strong>{saved.plan.title}</strong>
              {saved.document ? ` (${saved.document.filename})` : ""}.
            </p>
            <button
              type="button"
              onClick={() => void resume()}
              className="mt-3 rounded-lg bg-brand px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-brand-dark disabled:opacity-40"
            >
              Resume lesson
            </button>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted">
            No approved plan yet. The proposed plan appears in the chat for
            your review.
          </p>
        )}
      </section>
    </div>
  );
}

/**
 * The approved plan as the lesson's todo list. Every row always shows one of
 * three states, and the current row is highlighted so it is easy to match to
 * the question in the chat. The numbered circle is the same one the quiz
 * card uses.
 */
function PlanTodoList({
  plan,
  progress,
}: {
  plan: NonNullable<AgentState["lessonPlan"]>;
  progress: Record<string, { questions: number; solved: number }>;
}) {
  const { statuses, doneCount } = planStatuses(plan.objectives.map((o) => o.id), progress);
  const total = plan.objectives.length;
  return (
    <div data-testid="approved-plan">
      <p className="mt-3 font-display text-2xl leading-tight text-ink">{plan.title}</p>
      <p data-testid="plan-progress" className="mt-2 text-sm text-muted">
        {doneCount} of {total} objectives done
      </p>
      <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/[0.06]">
        <div
          className="h-full rounded-full bg-brand transition-all"
          style={{ width: `${total ? (doneCount / total) * 100 : 0}%` }}
        />
      </div>
      <ol className="mt-4 flex flex-col gap-1.5">
        {plan.objectives.map((o, i) => {
          const status = statuses[i];
          const badge =
            status === "done"
              ? "border-brand bg-brand text-white"
              : status === "current"
                ? "border-brand bg-white text-brand-dark"
                : "border-hairline bg-white text-muted";
          return (
            <li
              key={o.id}
              data-testid="plan-objective"
              data-done={status === "done"}
              data-status={status}
              aria-current={status === "current" ? "step" : undefined}
              className={`flex items-start gap-3 rounded-lg border-l-4 px-3 py-2.5 text-sm ${
                status === "current" ? "border-brand bg-brand-soft" : "border-transparent"
              }`}
            >
              <span
                aria-hidden
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-medium ${badge}`}
              >
                {status === "done" ? "✓" : i + 1}
              </span>
              <span className="min-w-0">
                <span className={`font-medium ${status === "done" ? "text-muted line-through" : "text-ink"}`}>
                  {o.title}
                </span>
                <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] ${BADGE[o.difficulty]}`}>{o.difficulty}</span>
                <span
                  className={`mt-0.5 block text-xs ${
                    status === "todo" ? "text-muted" : "font-medium text-brand-dark"
                  }`}
                >
                  {statusLabel(status, progress[o.id])}
                </span>
                <span className="mt-0.5 block text-muted">{o.summary}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const PublicQuestionSchema = z.object({
  id: z.string(),
  stem: z.string(),
  choices: z.array(z.object({ id: z.string(), text: z.string() })).min(2),
  objectiveTitle: z.string(),
  objectiveNumber: z.number(),
  objectiveCount: z.number(),
  questionNumber: z.number(),
  questionCount: z.number(),
});

const QuestionResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("question"), question: PublicQuestionSchema }),
  z.object({ kind: z.literal("complete"), message: z.string() }),
  z.object({ kind: z.literal("error"), message: z.string() }),
]);

const SummarySchema = z.object({
  kind: z.literal("summary"),
  title: z.string(),
  totals: z.object({
    questions: z.number(),
    solved: z.number(),
    firstTryCorrect: z.number(),
    wrongAttempts: z.number(),
  }),
  byObjective: z.array(
    z.object({
      objective: z.string(),
      difficulty: z.string(),
      questions: z.number(),
      solved: z.number(),
      firstTryCorrect: z.number(),
      wrongAttempts: z.number(),
    }),
  ),
});
type Summary = z.infer<typeof SummarySchema>;

/** Tool results arrive as JSON strings. Parse and validate in one place. */
function parseJson<T>(schema: z.ZodType<T>, result: unknown): T | null {
  try {
    const raw = typeof result === "string" ? JSON.parse(result) : result;
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
const parseQuestionResult = (r: unknown) => parseJson(QuestionResultSchema, r);
const parseSummary = (r: unknown) => parseJson(SummarySchema, r);

function SummaryCard({ summary }: { summary: Summary }) {
  const { totals } = summary;
  const stats = [
    { label: "Completed", value: `${totals.solved}/${totals.questions}` },
    { label: "Right on first try", value: `${totals.firstTryCorrect}/${totals.questions}` },
    { label: "Retries", value: `${totals.wrongAttempts}` },
  ];
  return (
    <div data-testid="summary-card" className="my-2 rounded-2xl border border-hairline bg-white p-5">
      <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
        <span aria-hidden className="text-brand">✦</span>
        Lesson report
      </p>
      <p className="mt-2 font-display text-2xl leading-tight text-ink">{summary.title}</p>
      <dl className="mt-4 grid grid-cols-3 gap-2">
        {stats.map((s) => (
          <div key={s.label} className="min-w-0 rounded-xl bg-brand-soft px-3 py-3">
            <dd className="font-display text-2xl leading-none text-brand-dark">{s.value}</dd>
            <dt className="mt-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
              {s.label}
            </dt>
          </div>
        ))}
      </dl>
      <p className="mt-5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">By objective</p>
      <ul className="mt-1 flex flex-col divide-y divide-hairline">
        {summary.byObjective.map((o) => (
          <li key={o.objective} className="py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex items-center gap-2 text-sm font-medium text-ink">
                {o.solved === o.questions ? (
                  <span aria-hidden className="text-brand">✓</span>
                ) : null}
                {o.objective}
              </span>
              <span className="shrink-0 text-xs text-muted">
                {o.firstTryCorrect}/{o.questions} first try
                {o.wrongAttempts > 0
                  ? ` · ${o.wrongAttempts} ${o.wrongAttempts === 1 ? "retry" : "retries"}`
                  : ""}
              </span>
            </div>
            <div aria-hidden className="mt-2 flex gap-1.5">
              {Array.from({ length: o.questions }, (_, q) => (
                <span
                  key={q}
                  className={
                    q < o.firstTryCorrect
                      ? "h-1.5 flex-1 rounded-full bg-brand"
                      : q < o.solved
                        ? "h-1.5 flex-1 rounded-full bg-brand/35"
                        : "h-1.5 flex-1 rounded-full bg-black/[0.06]"
                  }
                />
              ))}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-1.5 w-4 rounded-full bg-brand" />
          Right on first try
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-1.5 w-4 rounded-full bg-brand/35" />
          Right after a retry
        </span>
      </p>
      <p className="mt-2 text-xs text-muted">
        Retries are not counted against you. They only show where a second look may help.
      </p>
    </div>
  );
}
