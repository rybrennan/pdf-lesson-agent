import { describe, expect, it } from "vitest";
import { isUiCustomEvent, toBrowserSafeEvent } from "../streamFilter";

const SECRET = "correctChoiceId";

describe("toBrowserSafeEvent", () => {
  it("drops RAW events", () => {
    expect(toBrowserSafeEvent({ type: "RAW", event: { [SECRET]: "b" } })).toBeNull();
  });

  it("drops the model library's custom events", () => {
    for (const name of [
      "google-request-GenerateContentApiHandler",
      "google-response-GenerateContentApiHandler",
      "google-chunk-GenerateContentApiHandler",
    ]) {
      expect(toBrowserSafeEvent({ type: "CUSTOM", name, value: { [SECRET]: "b" } })).toBeNull();
    }
  });

  it("drops a custom event with no name", () => {
    expect(toBrowserSafeEvent({ type: "CUSTOM" })).toBeNull();
  });

  it("keeps the custom events the UI renders from", () => {
    for (const name of ["on_interrupt", "PredictState", "Exit", "copilotkit_manually_emit_message"]) {
      expect(toBrowserSafeEvent({ type: "CUSTOM", name, value: 1 })).toEqual({
        type: "CUSTOM",
        name,
        value: 1,
      });
    }
  });

  it("strips rawEvent from typed events and keeps the rest", () => {
    const out = toBrowserSafeEvent({
      type: "TEXT_MESSAGE_CONTENT",
      delta: "Look at the second paragraph.",
      rawEvent: { data: { [SECRET]: "b" } },
    });
    expect(out).toEqual({ type: "TEXT_MESSAGE_CONTENT", delta: "Look at the second paragraph." });
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });

  it("strips rawEvent from an allowed custom event too", () => {
    const out = toBrowserSafeEvent({ type: "CUSTOM", name: "on_interrupt", rawEvent: { [SECRET]: "b" } });
    expect(out).toEqual({ type: "CUSTOM", name: "on_interrupt" });
  });

  it("does not change the event it was given", () => {
    const event = { type: "STATE_SNAPSHOT", rawEvent: { x: 1 } };
    toBrowserSafeEvent(event);
    expect(event.rawEvent).toEqual({ x: 1 });
  });
});

describe("isUiCustomEvent", () => {
  it("is an allowlist: unknown names are refused", () => {
    expect(isUiCustomEvent("some-new-library-event")).toBe(false);
    expect(isUiCustomEvent("")).toBe(false);
    expect(isUiCustomEvent(undefined)).toBe(false);
  });
});
