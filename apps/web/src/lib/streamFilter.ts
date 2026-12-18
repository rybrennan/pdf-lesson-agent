/**
 * Decides which agent events may reach the browser.
 *
 * By default the agent connector forwards every raw LangGraph event to the
 * browser, both as RAW events and as a `rawEvent` field on the typed ones.
 * Those include nested model calls: drafted questions with their answer keys
 * and tutor replies before the leak guard has checked them. The model
 * provider library adds custom events that carry the same data. The UI
 * renders from the typed events only, so the rest are dropped on the server.
 */
export function isUiCustomEvent(name: string | undefined): boolean {
  if (!name) return false;
  return (
    name === "on_interrupt" ||
    name === "PredictState" ||
    name === "Exit" ||
    name.startsWith("copilotkit")
  );
}

type AgentEvent = { type?: unknown; name?: string; rawEvent?: unknown };

/**
 * Returns the event with its raw payload removed or null when the whole
 * event must be dropped.
 */
export function toBrowserSafeEvent<E extends AgentEvent>(
  event: E,
): Omit<E, "rawEvent"> | null {
  if (event.type === "RAW") return null;
  // The model provider library emits its own custom events with whole
  // requests and response chunks. Only the custom events the UI uses pass.
  if (event.type === "CUSTOM" && !isUiCustomEvent(event.name)) return null;
  const { rawEvent: _raw, ...safe } = event;
  void _raw;
  return safe;
}
