/**
 * CopilotKit runtime endpoint. The browser talks to this route, and this
 * route talks to the LangGraph agent server.
 */
import {
  CopilotRuntime,
  ExperimentalEmptyAdapter,
  copilotRuntimeNextJSAppRouterEndpoint,
} from "@copilotkit/runtime";
import { LangGraphAgent } from "@copilotkit/runtime/langgraph";
import { NextRequest, NextResponse } from "next/server";

const DEV_AGENT_URL = "http://localhost:8125";

/**
 * By default the agent connector forwards every raw LangGraph event to the
 * browser, both as RAW events and as a `rawEvent` field on the typed ones.
 * Those include nested model calls: drafted questions with their answer keys
 * and tutor replies before the leak guard has checked them. The model
 * provider library adds custom events that carry the same data. The UI
 * renders from the typed events only, so the rest are dropped here on the
 * server.
 */
function isUiCustomEvent(name: string | undefined): boolean {
  if (!name) return false;
  return (
    name === "on_interrupt" ||
    name === "PredictState" ||
    name === "Exit" ||
    name.startsWith("copilotkit")
  );
}

class QuietLangGraphAgent extends LangGraphAgent {
  run(input: Parameters<LangGraphAgent["run"]>[0]) {
    const source = super.run(input);
    type Out = typeof source;
    const ObservableCtor = source.constructor as new (
      subscribe: (subscriber: {
        next: (value: unknown) => void;
        error: (err: unknown) => void;
        complete: () => void;
      }) => unknown,
    ) => Out;
    return new ObservableCtor((subscriber) =>
      source.subscribe({
        next: (event) => {
          const type = event.type as string;
          if (type === "RAW") return;
          // The model provider library also emits its own custom events with
          // whole requests and response chunks. Only the custom events the UI
          // uses are let through.
          if (type === "CUSTOM" && !isUiCustomEvent((event as { name?: string }).name)) return;
          const { rawEvent: _raw, ...safe } = event as typeof event & { rawEvent?: unknown };
          void _raw;
          subscriber.next(safe);
        },
        error: (err) => subscriber.error(err),
        complete: () => subscriber.complete(),
      }),
    );
  }
}

// Built on the first request, not at module load, so `next build` does not
// bake a localhost URL into a production bundle.
let handler: ((req: Request) => Response | Promise<Response>) | null = null;

function getHandler() {
  if (handler) return handler;

  const deploymentUrl = process.env.LANGGRAPH_DEPLOYMENT_URL;
  if (!deploymentUrl && process.env.NODE_ENV === "production") {
    throw new Error("LANGGRAPH_DEPLOYMENT_URL is required in production.");
  }

  const runtime = new CopilotRuntime({
    agents: {
      // "default" matches the agent name in components/Providers.tsx and
      // the graph id in apps/agent/langgraph.json.
      default: new QuietLangGraphAgent({
        deploymentUrl: deploymentUrl ?? DEV_AGENT_URL,
        graphId: "default",
        ...(process.env.LANGSMITH_API_KEY
          ? { langsmithApiKey: process.env.LANGSMITH_API_KEY }
          : {}),
      }),
    },
  });

  handler = copilotRuntimeNextJSAppRouterEndpoint({
    runtime,
    // The agent does all model calls itself, so the runtime needs no LLM.
    serviceAdapter: new ExperimentalEmptyAdapter(),
    endpoint: "/api/copilotkit",
  }).handleRequest;
  return handler;
}

export const POST = async (req: NextRequest) => {
  try {
    return await getHandler()(req);
  } catch (err) {
    console.error("[copilotkit/route] request failed:", err);
    return NextResponse.json(
      { error: "Internal error while handling the CopilotKit request." },
      { status: 500 },
    );
  }
};
