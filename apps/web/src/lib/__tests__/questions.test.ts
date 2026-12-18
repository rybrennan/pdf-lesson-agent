import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@lesson/db", () => ({
  getQuestion: vi.fn(),
  isSolved: vi.fn(),
  recordAttempt: vi.fn(),
}));

import { getQuestion, isSolved, recordAttempt } from "@lesson/db";
import { grade, solvedState } from "../questions";

const QUESTION = {
  id: "q1",
  planId: "p1",
  objectiveId: "o1",
  position: 0,
  stem: "Which process splits water using light?",
  choices: [
    { id: "a", text: "Glycolysis" },
    { id: "b", text: "Photolysis" },
    { id: "c", text: "Fermentation" },
    { id: "d", text: "Osmosis" },
  ],
  correctChoiceId: "b",
  explanation: "EXPLANATION-TEXT",
  sourceQuote: "SOURCE-QUOTE-TEXT",
  hints: ["HINT-ONE", "HINT-TWO"],
};

const mockQuestion = vi.mocked(getQuestion);
const mockSolved = vi.mocked(isSolved);
const mockAttempt = vi.mocked(recordAttempt);

beforeEach(() => {
  vi.clearAllMocks();
  mockQuestion.mockResolvedValue(QUESTION as never);
});

describe("grade", () => {
  it("returns the explanation and quote for a correct answer", async () => {
    mockAttempt.mockResolvedValue(1);
    expect(await grade("q1", "b")).toEqual({
      ok: true,
      correct: true,
      explanation: "EXPLANATION-TEXT",
      sourceQuote: "SOURCE-QUOTE-TEXT",
      attempt: 1,
    });
    expect(mockAttempt).toHaveBeenCalledWith("q1", "b", true);
  });

  it("returns only a hint for a wrong answer", async () => {
    mockAttempt.mockResolvedValue(1);
    const result = await grade("q1", "a");
    expect(result).toEqual({ ok: true, correct: false, hint: "HINT-ONE", attempt: 1 });
    const sent = JSON.stringify(result);
    expect(sent).not.toContain("EXPLANATION-TEXT");
    expect(sent).not.toContain("SOURCE-QUOTE-TEXT");
    expect(sent).not.toContain("correctChoiceId");
    expect(sent).not.toContain("HINT-TWO");
    expect(mockAttempt).toHaveBeenCalledWith("q1", "a", false);
  });

  it("gives the next hint on the second wrong answer", async () => {
    mockAttempt.mockResolvedValue(2);
    expect(await grade("q1", "c")).toMatchObject({ correct: false, hint: "HINT-TWO" });
  });

  it("repeats the last hint once the hints run out", async () => {
    mockAttempt.mockResolvedValue(7);
    expect(await grade("q1", "c")).toMatchObject({ correct: false, hint: "HINT-TWO", attempt: 7 });
  });

  it("falls back to a plain prompt when a question has no hints", async () => {
    mockQuestion.mockResolvedValue({ ...QUESTION, hints: [] } as never);
    mockAttempt.mockResolvedValue(1);
    expect(await grade("q1", "a")).toMatchObject({ correct: false, hint: "Try again." });
  });

  it("refuses an unknown question without recording an attempt", async () => {
    mockQuestion.mockResolvedValue(null);
    expect(await grade("nope", "a")).toEqual({ ok: false, error: "Unknown question." });
    expect(mockAttempt).not.toHaveBeenCalled();
  });

  it("refuses a choice that is not on the question without recording an attempt", async () => {
    expect(await grade("q1", "z")).toEqual({ ok: false, error: "Unknown choice." });
    expect(mockAttempt).not.toHaveBeenCalled();
  });

  it("treats a database error on lookup as an unknown question", async () => {
    mockQuestion.mockRejectedValue(new Error("db down"));
    expect(await grade("q1", "b")).toEqual({ ok: false, error: "Unknown question." });
  });
});

describe("solvedState", () => {
  it("reveals nothing about an unsolved question", async () => {
    mockSolved.mockResolvedValue(false);
    expect(await solvedState("q1")).toEqual({ solved: false });
  });

  it("returns the answer and explanation once solved", async () => {
    mockSolved.mockResolvedValue(true);
    expect(await solvedState("q1")).toEqual({
      solved: true,
      choiceId: "b",
      explanation: "EXPLANATION-TEXT",
      sourceQuote: "SOURCE-QUOTE-TEXT",
    });
  });

  it("reveals nothing for an unknown question", async () => {
    mockQuestion.mockResolvedValue(null);
    expect(await solvedState("nope")).toEqual({ solved: false });
    expect(mockSolved).not.toHaveBeenCalled();
  });
});
