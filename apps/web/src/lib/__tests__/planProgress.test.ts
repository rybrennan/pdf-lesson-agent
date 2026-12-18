import { describe, expect, it } from "vitest";
import { planStatuses, statusLabel } from "../planProgress";

const IDS = ["obj-1", "obj-2", "obj-3"];

describe("planStatuses", () => {
  it("marks the first objective current before any answers exist", () => {
    expect(planStatuses(IDS, {})).toEqual({ statuses: ["current", "todo", "todo"], doneCount: 0 });
  });

  it("moves current to the first objective that is not done", () => {
    const progress = { "obj-1": { questions: 2, solved: 2 }, "obj-2": { questions: 2, solved: 1 } };
    expect(planStatuses(IDS, progress)).toEqual({ statuses: ["done", "current", "todo"], doneCount: 1 });
  });

  it("has no current objective once every one is done", () => {
    const all = Object.fromEntries(IDS.map((id) => [id, { questions: 2, solved: 2 }]));
    expect(planStatuses(IDS, all)).toEqual({ statuses: ["done", "done", "done"], doneCount: 3 });
  });

  it("does not count an objective with no questions as done", () => {
    expect(planStatuses(["obj-1"], { "obj-1": { questions: 0, solved: 0 } }).statuses).toEqual(["current"]);
  });
});

describe("statusLabel", () => {
  it("shows the answer count for the current objective", () => {
    expect(statusLabel("current", { questions: 2, solved: 1 })).toBe("In progress · 1 of 2 answered");
  });
  it("covers the other states", () => {
    expect(statusLabel("current", undefined)).toBe("Up next");
    expect(statusLabel("done", { questions: 2, solved: 2 })).toBe("Done");
    expect(statusLabel("todo", undefined)).toBe("Not started");
  });
});
