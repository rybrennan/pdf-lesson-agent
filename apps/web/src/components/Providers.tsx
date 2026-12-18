"use client";

import { useSyncExternalStore, type ReactNode } from "react";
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
 * Drop a stuck conversation but keep the approved plan. The page reloads
 * into a fresh chat and offers to resume the lesson from Postgres.
 */
export function restartChat() {
  window.localStorage.removeItem(THREAD_KEY);
  window.location.reload();
}

/** The saved thread id. One is created on the first visit. */
function readThreadId(): string {
  let id = window.localStorage.getItem(THREAD_KEY);
  if (!id) {
    id = crypto.randomUUID();
    window.localStorage.setItem(THREAD_KEY, id);
  }
  return id;
}

// The id never changes while the page is open, so there is nothing to watch.
function subscribeToNothing() {
  return () => {};
}

/**
 * Wraps the app in CopilotKit with a thread id that survives a page
 * reload, so coming back to the tab resumes the same lesson: the chat, the
 * approved plan and the current question. Answers are in Postgres already.
 */
export function Providers({ children }: { children: ReactNode }) {
  const threadId = useSyncExternalStore(subscribeToNothing, readThreadId, () => null);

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
