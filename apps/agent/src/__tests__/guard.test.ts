import { describe, expect, it, vi } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import { fallbackFor, guardReply, SAFE_FALLBACK, textOf } from "../tutor";

const QUESTION = {
  stem: "Where does the Calvin cycle take place?",
  choices: [
    { id: "a", text: "In the thylakoid membranes" },
    { id: "b", text: "In the stroma" },
    { id: "c", text: "In the mesophyll cell wall" },
    { id: "d", text: "Inside a granum" },
  ],
  correctChoiceId: "b",
};
const say = (content: string) => new AIMessage({ content });
const noRewrite = vi.fn(async () => say("unused"));

describe("guardReply", () => {
  it("passes a clean reply through untouched", async () => {
    const reply = say("Think about which stage needs light directly.");
    const result = await guardReply({ response: reply, question: QUESTION, rewrite: noRewrite });
    expect(result.outcome).toBe("clean");
    expect(result.message).toBe(reply);
    expect(noRewrite).not.toHaveBeenCalled();
  });

  it("replaces a leaking reply with a clean rewrite", async () => {
    const result = await guardReply({
      response: say("It is in the stroma."),
      question: QUESTION,
      rewrite: async () => say("Think about the two regions of a chloroplast."),
    });
    expect(result.outcome).toBe("rewritten");
    expect(textOf(result.message)).not.toMatch(/stroma/i);
  });

  it("falls back to the safe reply when the rewrite leaks too", async () => {
    const result = await guardReply({
      response: say("It is in the stroma."),
      question: QUESTION,
      rewrite: async () => say("The answer is B."),
    });
    expect(result.outcome).toBe("fallback");
    expect(textOf(result.message)).toBe(SAFE_FALLBACK);
  });

  it("uses the reader to catch a paraphrase the rules miss", async () => {
    const reader = vi.fn(async (text: string) => (text.includes("fluid") ? "paraphrase" : null));
    const result = await guardReply({
      response: say("It is the fluid part, not the membranes."),
      question: QUESTION,
      reader,
      rewrite: async () => say("Recall which stage does not need light directly."),
    });
    expect(result.outcome).toBe("rewritten");
    expect(result.reason).toBe("paraphrase");
  });

  it("sends the safe reply if a check cannot run", async () => {
    const result = await guardReply({
      response: say("Some reply."),
      question: QUESTION,
      reader: async () => {
        throw new Error("rate limited");
      },
      rewrite: noRewrite,
    });
    expect(result.outcome).toBe("fallback");
    expect(textOf(result.message)).toBe(SAFE_FALLBACK);
  });

  it("sends the safe reply if the rewrite call fails", async () => {
    const result = await guardReply({
      response: say("The answer is B."),
      question: QUESTION,
      rewrite: async () => {
        throw new Error("model down");
      },
    });
    expect(result.outcome).toBe("fallback");
  });
});

describe("guardReply rewrite rules", () => {
  it("rejects a rewrite that tries to call a tool", async () => {
    const result = await guardReply({
      response: say("It is in the stroma."),
      question: QUESTION,
      rewrite: async () =>
        new AIMessage({ content: "", tool_calls: [{ name: "presentQuestion", args: {}, id: "x", type: "tool_call" }] }),
    });
    expect(result.outcome).toBe("fallback");
    expect(result.message.tool_calls ?? []).toHaveLength(0);
  });
});

describe("fallbackFor", () => {
  it("offers the question's first stored hint", () => {
    expect(fallbackFor({ hints: ["Think about the two regions.", "x"] })).toMatch(/Think about the two regions\./);
  });
  it("uses the plain safe reply when there is no hint", () => {
    expect(fallbackFor({ hints: [] })).toBe(SAFE_FALLBACK);
  });
});
