"use client";

import { useEffect, useState, type ReactNode } from "react";
import { CopilotKit } from "@copilotkit/react-core";

const THREAD_KEY = "lesson:threadId";
/** Id of the approved plan, so a lesson can be resumed from Postgres. */
export const PLAN_KEY = "lesson:planId";

/** Forget the saved lesson and start a fresh conversation. */
export function startNewLesson() {
  window.localStorage.removeItem(THREAD_KEY);
  window.localStorage.removeItem(PLAN_KEY);
  window.location.reload();
}

/**
 * Wraps the app in CopilotKit with a thread id that survives a page
 * reload, so coming back to the tab resumes the same lesson: the chat, the
 * approved plan and the current question. Answers are in Postgres already.
 */
export function Providers({ children }: { children: ReactNode }) {
  const [threadId, setThreadId] = useState<string | null>(null);

  useEffect(() => {
    let id = window.localStorage.getItem(THREAD_KEY);
    if (!id) {
      id = crypto.randomUUID();
      window.localStorage.setItem(THREAD_KEY, id);
    }
    setThreadId(id);
  }, []);

  // The id lives in the browser, so there is nothing to render on the server.
  if (!threadId) return null;

  return (
    <CopilotKit
      runtimeUrl="/api/copilotkit"
      agent="default"
      threadId={threadId}
      showDevConsole={false}
      enableInspector={false}
    >
      {children}
    </CopilotKit>
  );
}
