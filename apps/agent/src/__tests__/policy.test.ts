import { describe, expect, it } from "vitest";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { NEXT_QUESTION_MESSAGE, SHOW_RESULTS_MESSAGE, turnPolicy } from "../policy";

const approved = { status: "approved" as const };
const toolMsg = (name: string, content: string, status: "success" | "error" = "success") =>
  new ToolMessage({ name, content, status, tool_call_id: "t1" });

describe("turnPolicy", () => {
  it("forces the first question right after the plan is approved", () => {
    const p = turnPolicy({ lessonPlan: approved, messages: [toolMsg("proposeLessonPlan", "approved")] });
    expect(p).toEqual({ kind: "force", tool: "presentQuestion" });
  });
  it("does not force a question when the plan was rejected", () => {
    const p = turnPolicy({ lessonPlan: null, messages: [toolMsg("proposeLessonPlan", "rejected", "error")] });
    expect(p.kind).toBe("free");
  });
  it("forces the next question when the learner presses Continue", () => {
    const p = turnPolicy({ lessonPlan: approved, messages: [new HumanMessage(NEXT_QUESTION_MESSAGE)] });
    expect(p).toEqual({ kind: "force", tool: "presentQuestion" });
  });
  it("takes the same path when the learner presses See my results", () => {
    const p = turnPolicy({ lessonPlan: approved, messages: [new HumanMessage(SHOW_RESULTS_MESSAGE)] });
    expect(p).toEqual({ kind: "force", tool: "presentQuestion" });
  });
  it("allows only text right after a question is shown", () => {
    const p = turnPolicy({ lessonPlan: approved, messages: [toolMsg("presentQuestion", '{"kind":"question"}')] });
    expect(p.kind).toBe("text");
  });
  it("forces the report when the last question is done", () => {
    const p = turnPolicy({ lessonPlan: approved, messages: [toolMsg("presentQuestion", '{"kind":"complete","message":"x"}')] });
    expect(p).toEqual({ kind: "force", tool: "summarizeLesson" });
  });
  it("allows only text after results are fetched", () => {
    const p = turnPolicy({ lessonPlan: approved, messages: [toolMsg("summarizeLesson", "{}")] });
    expect(p.kind).toBe("text");
  });
  it("leaves ordinary chat to the model", () => {
    expect(turnPolicy({ lessonPlan: approved, messages: [new HumanMessage("Can I get a hint?")] }).kind).toBe("free");
    expect(turnPolicy({ lessonPlan: approved, messages: [new AIMessage("hi")] }).kind).toBe("free");
    expect(turnPolicy({ messages: [] }).kind).toBe("free");
  });
});
