/**
 * Turning per-objective answer counts into the plan's todo list. The lesson
 * runs in order, so the current objective is the first one not yet done.
 */
export type ObjectiveCounts = { questions: number; solved: number };
export type ObjectiveStatus = "done" | "current" | "todo";

export function isDone(p: ObjectiveCounts | undefined): boolean {
  return !!p && p.questions > 0 && p.solved === p.questions;
}

export function planStatuses(
  objectiveIds: string[],
  progress: Record<string, ObjectiveCounts | undefined>,
): { statuses: ObjectiveStatus[]; doneCount: number } {
  let currentTaken = false;
  let doneCount = 0;
  const statuses = objectiveIds.map((id): ObjectiveStatus => {
    if (isDone(progress[id])) {
      doneCount += 1;
      return "done";
    }
    if (!currentTaken) {
      currentTaken = true;
      return "current";
    }
    return "todo";
  });
  return { statuses, doneCount };
}

/** The short status shown at the end of a row's title. */
export function statusLabel(status: ObjectiveStatus, p: ObjectiveCounts | undefined): string {
  if (status === "done") return "Done";
  if (status === "todo") return "Not started";
  // No questions yet means the lesson has reached this objective but has not
  // shown its first question.
  return p && p.questions > 0 ? `In progress · ${p.solved} of ${p.questions} answered` : "Up next";
}
