import type { BaseMessage, ToolMessage } from "@langchain/core/messages";
import type { LessonPlanRow } from "@lesson/db";

/** The message the widget's Continue button sends. */
export const NEXT_QUESTION_MESSAGE = "Next question, please.";

/**
 * What the next model turn is allowed to do. The lesson's fixed steps are
 * decided here in code, so the model cannot skip one or repeat one.
 *
 *   plan just approved            -> must call presentQuestion
 *   learner pressed Continue      -> must call presentQuestion
 *   last question just completed  -> must call summarizeLesson
 *   a question was just shown     -> text only (no second question)
 *   results were just fetched     -> text only (write the report)
 *   anything else                 -> the model chooses
 */
export type TurnPolicy =
  | { kind: "force"; tool: "presentQuestion" | "summarizeLesson" }
  | { kind: "text" }
  | { kind: "free" };

export function turnPolicy(state: {
  lessonPlan?: Pick<LessonPlanRow, "status"> | null;
  messages?: BaseMessage[];
}): TurnPolicy {
  const last = state.messages?.[state.messages.length - 1];
  if (!last) return { kind: "free" };
  const type = last.getType();
  const content = typeof last.content === "string" ? last.content : "";
  const approved = state.lessonPlan?.status === "approved";

  if (type === "tool") {
    const tool = last as ToolMessage;
    if (tool.name === "proposeLessonPlan" && tool.status === "success" && approved) {
      return { kind: "force", tool: "presentQuestion" };
    }
    if (tool.name === "presentQuestion") {
      return content.includes('"kind":"complete"')
        ? { kind: "force", tool: "summarizeLesson" }
        : { kind: "text" };
    }
    if (tool.name === "summarizeLesson") return { kind: "text" };
  }
  if (type === "human" && approved && content.trim() === NEXT_QUESTION_MESSAGE) {
    return { kind: "force", tool: "presentQuestion" };
  }
  return { kind: "free" };
}
