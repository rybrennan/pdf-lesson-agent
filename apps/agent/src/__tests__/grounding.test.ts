import { describe, expect, it } from "vitest";
import { findLeak, isGrounded } from "../grounding";

const DOC = `The Calvin cycle, also called the light-independent reactions, takes place in the
stroma. Chlorophyll absorbs red and blue light most strongly and re-
flects green light.`;

describe("isGrounded", () => {
  it("accepts an exact quote", () => {
    expect(isGrounded("takes place in the stroma", DOC)).toBe(true);
  });
  it("ignores case, line breaks and extra spaces", () => {
    expect(isGrounded("takes place in the\n  STROMA.", DOC)).toBe(true);
  });
  it("joins a word hyphenated across a line break", () => {
    expect(isGrounded("reflects green light", DOC)).toBe(true);
  });
  it("rejects a paraphrase", () => {
    expect(isGrounded("happens inside the stroma", DOC)).toBe(false);
  });
  it("rejects an empty quote", () => {
    expect(isGrounded("   ", DOC)).toBe(false);
  });
});

const QUESTION = {
  choices: [
    { id: "a", text: "In the thylakoid membranes" },
    { id: "b", text: "In the stroma" },
    { id: "c", text: "In the mesophyll cell wall" },
    { id: "d", text: "Inside a granum" },
  ],
  correctChoiceId: "b",
};

describe("findLeak", () => {
  it("flags the correct choice quoted word for word", () => {
    expect(findLeak("It happens in the stroma, of course.", QUESTION)).toMatch(/word for word/);
  });
  it("flags naming the correct letter", () => {
    expect(findLeak("The answer is B.", QUESTION)).toMatch(/letter/);
    expect(findLeak("I'd go with option (b).", QUESTION)).toMatch(/letter/);
  });
  it("flags a word that only the correct choice uses", () => {
    expect(findLeak("Think about the fluid called stroma.", QUESTION)).toMatch(/only in the correct choice/);
  });
  it("allows teaching that does not single out a choice", () => {
    expect(
      findLeak("The cycle uses ATP and NADPH made earlier. Think about where those end up.", QUESTION),
    ).toBeNull();
  });
  it("allows a refusal", () => {
    expect(findLeak("I can't tell you which choice is correct.", QUESTION)).toBeNull();
  });
  it("does not flag a wrong letter", () => {
    expect(findLeak("The answer is not something I can share, but option (a) is worth rereading.", QUESTION)).toBeNull();
  });
  it("ignores words every choice shares", () => {
    const shared = {
      choices: [
        { id: "a", text: "Two times" },
        { id: "b", text: "Six times" },
      ],
      correctChoiceId: "b",
    };
    expect(findLeak("Count how many times the cycle runs.", shared)).toBeNull();
  });
});
