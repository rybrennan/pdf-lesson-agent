"use client";

import { useRef, useState } from "react";
import { z } from "zod";
import { useCoAgent } from "@copilotkit/react-core";
import { CopilotSidebar } from "@copilotkit/react-ui";
import {
  useAgent,
  useCopilotKit,
  useInterrupt,
  useRenderTool,
} from "@copilotkit/react-core/v2";
import { QuizWidget, type PublicQuestion } from "@/components/QuizWidget";
import { PlanReview, parsePlanPayload } from "@/components/PlanReview";

type Objective = {
  id: string;
  title: string;
  difficulty: "beginner" | "intermediate" | "advanced";
  summary: string;
};

/** The slice of agent state this page reads. Mirrors the agent's annotation. */
type AgentState = {
  lessonPlan?: { id: string; title: string; objectives: Objective[] };
};

type UploadedDocument = {
  id: string;
  filename: string;
  pageCount: number;
  charCount: number;
};

export default function LessonPage() {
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
      return <PlanReview plan={plan} onDecide={(d) => resolve(d)} />;
    },
  });

  // Generative UI: the agent's backend `presentQuestion` tool returns the
  // public half of a question and this renders it as the quiz widget.
  useRenderTool({
    name: "presentQuestion",
    parameters: z.object({}),
    render: ({ status, result }) => {
      if (status !== "complete") {
        return <p className="my-2 text-sm text-gray-500">Preparing a question...</p>;
      }
      const question = parsePublicQuestion(result);
      if (!question) {
        return <p className="my-2 text-sm text-red-700">Could not load the question.</p>;
      }
      return <QuizWidget question={question} />;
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
        <p className="my-2 text-sm text-gray-500">Reading the document and drafting a plan...</p>
      ),
  });

  return (
    <main className="min-h-screen bg-slate-50">
      <Workspace />
      <CopilotSidebar
        defaultOpen
        clickOutsideToClose={false}
        labels={{
          title: "Learning assistant",
          initial:
            "Upload a PDF and I'll turn it into a lesson. I'll propose a plan first and wait for your approval.",
        }}
      />
    </main>
  );
}

function Workspace() {
  const { state } = useCoAgent<AgentState>({ name: "default", initialState: {} });
  const { agent } = useAgent();
  const { copilotkit } = useCopilotKit();

  const inputRef = useRef<HTMLInputElement>(null);
  const [doc, setDoc] = useState<UploadedDocument | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const plan = state?.lessonPlan;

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
      // Hand off to the agent. It reads the text from Postgres by id, so the
      // document itself never travels through the chat.
      agent.addMessage({
        id: crypto.randomUUID(),
        role: "user",
        content: `I uploaded "${uploaded.filename}" (document id: ${uploaded.id}). Please propose a lesson plan.`,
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

  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="text-2xl font-semibold text-slate-900">PDF to lesson</h1>
      <p className="mt-1 text-sm text-slate-600">
        Upload a document. The agent proposes a plan, you approve it, then it
        quizzes you one objective at a time.
      </p>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">1. Source document</h2>
        <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white">
          {busy ? "Uploading..." : doc ? "Upload a different PDF" : "Upload PDF"}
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
        {doc && (
          <p data-testid="doc-summary" className="mt-3 text-sm text-slate-700">
            <strong>{doc.filename}</strong> · {doc.pageCount} pages ·{" "}
            {doc.charCount.toLocaleString()} characters of text
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
      </section>

      <section className="mt-4 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">2. Lesson plan</h2>
        {plan ? (
          <div data-testid="approved-plan">
            <p className="mt-2 text-sm font-medium text-slate-900">{plan.title}</p>
            <ol className="mt-3 flex flex-col gap-2">
              {plan.objectives.map((o, i) => (
                <li key={o.id} className="flex items-start gap-3 text-sm">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-slate-300 text-xs text-slate-500">
                    {i + 1}
                  </span>
                  <span>
                    <span className="font-medium text-slate-900">{o.title}</span>
                    <span className="ml-2 text-xs text-slate-500">{o.difficulty}</span>
                    <span className="block text-slate-600">{o.summary}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="mt-2 text-sm text-slate-500">
            No approved plan yet. The proposed plan appears in the chat for
            your review.
          </p>
        )}
      </section>
    </div>
  );
}

function parsePublicQuestion(result: unknown): PublicQuestion | null {
  const schema = z.object({
    id: z.string(),
    objective: z.string(),
    stem: z.string(),
    choices: z.array(z.object({ id: z.string(), text: z.string() })).min(2),
  });
  try {
    const raw = typeof result === "string" ? JSON.parse(result) : result;
    const parsed = schema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
