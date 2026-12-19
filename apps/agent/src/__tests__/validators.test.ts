import { describe, expect, it } from "vitest";
import { validateDraft, type DraftPlan } from "../plan";
import { keepValidQuestions, replaceLeakingHints, trimExtras, validateQuestions, type DraftQuestions } from "../quiz";

const DOC = `Photosynthesis is the process by which plants, algae and some bacteria convert light energy into
chemical energy stored in glucose. The Calvin cycle, also called the light-independent reactions, takes
place in the stroma. The light-dependent reactions occur in the thylakoid membranes and require light
directly. Water molecules are split to replace the lost electrons, a step called photolysis.`;

function plan(overrides: Partial<DraftPlan> = {}): DraftPlan {
  return {
    title: "Photosynthesis",
    objectives: [
      { title: "Define photosynthesis", difficulty: "beginner", summary: "s", sourceQuote: "convert light energy into chemical energy stored in glucose" },
      { title: "Locate the Calvin cycle", difficulty: "intermediate", summary: "s", sourceQuote: "The Calvin cycle, also called the light-independent reactions" },
      { title: "Describe the light reactions", difficulty: "advanced", summary: "s", sourceQuote: "occur in the thylakoid membranes and require light" },
    ],
    ...overrides,
  };
}

describe("validateDraft (lesson plan)", () => {
  it("accepts a grounded plan", () => {
    expect(validateDraft(plan(), DOC)).toEqual([]);
  });
  it("rejects too few objectives", () => {
    const p = plan();
    p.objectives = p.objectives.slice(0, 2);
    expect(validateDraft(p, DOC).join(" ")).toMatch(/between 3 and 6/);
  });
  it("rejects a quote that is not in the document", () => {
    const p = plan();
    p.objectives[0].sourceQuote = "plants make sugar out of sunlight and air";
    expect(validateDraft(p, DOC).join(" ")).toMatch(/not found word for word/);
  });
  it("rejects a quote too short to be evidence", () => {
    const p = plan();
    p.objectives[0].sourceQuote = "light energy";
    expect(validateDraft(p, DOC).join(" ")).toMatch(/too short/);
  });
  it("rejects duplicate objectives", () => {
    const p = plan();
    p.objectives[1].title = "define photosynthesis";
    expect(validateDraft(p, DOC).join(" ")).toMatch(/duplicates/);
  });
});

function questions(): DraftQuestions {
  return {
    questions: [
      {
        stem: "Where does the Calvin cycle take place?",
        choices: ["In the thylakoid membranes", "In the stroma", "In the cell wall", "Inside a granum"],
        correctIndex: 1,
        explanation: "The document says it takes place in the stroma.",
        hints: [
          "Think about the two main regions of a chloroplast.",
          "This stage does not need light directly.",
          "It is the fluid region, not the membranes.",
        ],
        sourceQuote: "takes place in the stroma",
      },
      {
        stem: "What is the splitting of water molecules called?",
        choices: ["Carbon fixation", "Denaturation", "Photolysis", "Respiration"],
        correctIndex: 2,
        explanation: "The document calls this step photolysis.",
        hints: [
          "It happens in the light-dependent reactions.",
          "It replaces electrons that were lost.",
          "It releases oxygen as a result.",
        ],
        sourceQuote: "a step called photolysis",
      },
    ],
  };
}

describe("validateQuestions", () => {
  it("accepts well-formed, grounded questions", () => {
    expect(validateQuestions(questions(), DOC)).toEqual([]);
  });
  it("rejects a hint that contains the answer", () => {
    const q = questions();
    q.questions[0].hints[2] = "Remember, it is in the stroma.";
    expect(validateQuestions(q, DOC).join(" ")).toMatch(/hint 3: gives away the answer/);
  });
  it("rejects a stem that contains the answer", () => {
    const q = questions();
    q.questions[1].stem = "Photolysis is the name of which step?";
    expect(validateQuestions(q, DOC).join(" ")).toMatch(/stem contains the correct answer/);
  });
  it("rejects an ungrounded source quote", () => {
    const q = questions();
    q.questions[0].sourceQuote = "the cycle runs in the stroma region";
    expect(validateQuestions(q, DOC).join(" ")).toMatch(/not found word for word/);
  });
  it("rejects duplicate choices", () => {
    const q = questions();
    q.questions[0].choices[3] = "in the STROMA";
    expect(validateQuestions(q, DOC).join(" ")).toMatch(/duplicate choices/);
  });
  it("rejects an out-of-range answer index", () => {
    const q = questions();
    q.questions[0].correctIndex = 4;
    expect(validateQuestions(q, DOC).join(" ")).toMatch(/out of range/);
  });
  it("rejects the wrong number of choices or questions", () => {
    const q = questions();
    q.questions[0].choices.pop();
    q.questions.push(q.questions[1]);
    const problems = validateQuestions(q, DOC).join(" ");
    expect(problems).toMatch(/exactly 2 questions/);
    expect(problems).toMatch(/exactly 4/);
  });
});

describe("replaceLeakingHints", () => {
  it("swaps only the leaking hint and leaves a valid draft", () => {
    const q = questions();
    q.questions[0].hints[2] = "Remember, it is in the stroma.";
    const fixed = replaceLeakingHints(q, "Locate the Calvin cycle");
    expect(fixed.questions[0].hints[0]).toBe(q.questions[0].hints[0]);
    expect(fixed.questions[0].hints[2]).toMatch(/Re-read the part of the document/);
    expect(validateQuestions(fixed, DOC)).toEqual([]);
  });
});

describe("keepValidQuestions", () => {
  it("keeps the grounded question and drops the ungrounded one", () => {
    const q = questions();
    q.questions[1].sourceQuote = "water gets split in a step named photolysis";
    const kept = keepValidQuestions(q, DOC);
    expect(kept.questions).toHaveLength(1);
    expect(kept.questions[0].stem).toBe(q.questions[0].stem);
  });
  it("keeps nothing when every question fails", () => {
    const q = questions();
    q.questions.forEach((x) => (x.sourceQuote = "not in the document at all"));
    expect(keepValidQuestions(q, DOC).questions).toHaveLength(0);
  });
});

describe("trimExtras", () => {
  const q = (choices: string[], correctIndex: number, hints = ["h1", "h2", "h3"]) => ({
    stem: "Which one is it?",
    choices,
    correctIndex,
    sourceQuote: "quote",
    explanation: "because",
    hints,
  });
  it("drops a fifth choice and keeps the correct one", () => {
    const out = trimExtras({ questions: [q(["a", "b", "c", "d", "e"], 1)] }).questions[0];
    expect(out.choices).toEqual(["a", "b", "c", "d"]);
    expect(out.choices[out.correctIndex]).toBe("b");
  });
  it("never drops the correct choice when it is the last one", () => {
    const out = trimExtras({ questions: [q(["a", "b", "c", "d", "e"], 4)] }).questions[0];
    expect(out.choices).toHaveLength(4);
    expect(out.choices[out.correctIndex]).toBe("e");
  });
  it("keeps the first three hints", () => {
    const out = trimExtras({ questions: [q(["a", "b", "c", "d"], 0, ["1", "2", "3", "4"])] }).questions[0];
    expect(out.hints).toEqual(["1", "2", "3"]);
  });
  it("leaves a well-formed question alone and cannot fix too few choices", () => {
    expect(trimExtras({ questions: [q(["a", "b", "c", "d"], 2)] }).questions[0].choices).toHaveLength(4);
    expect(trimExtras({ questions: [q(["a", "b", "c"], 2)] }).questions[0].choices).toHaveLength(3);
  });
});
