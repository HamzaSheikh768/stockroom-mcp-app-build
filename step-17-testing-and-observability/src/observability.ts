import { createHash } from "node:crypto";

// Why: Cloudflare's tracing API only exists in the Workers runtime. Node scripts
// (migrations, evals) import the same modules, so the tracer is loaded lazily and
// every helper becomes a no-op when it is unavailable.
// Kyun: Cloudflare tracing API sirf Workers runtime mein hoti hai. Node scripts
// bhi wahi modules import karte hain, is liye tracer lazily load hota hai aur
// available na ho to helper no-op ban jata hai.
type WorkersTracing = typeof import("cloudflare:workers").tracing;

let tracingPromise: Promise<WorkersTracing | undefined> | undefined;
function loadTracing(): Promise<WorkersTracing | undefined> {
  tracingPromise ??= import("cloudflare:workers")
    .then((module) => module.tracing)
    .catch(() => undefined);
  return tracingPromise;
}

/** Short, stable pseudonym for logs and spans; never the raw user or company ID. */
export function pseudonym(value: string | undefined): string {
  return value ? createHash("sha256").update(value).digest("hex").slice(0, 20) : "unknown";
}

export type SpanAttributes = Record<string, string | number | boolean | undefined>;

function cleanAttributes(attributes: SpanAttributes): Record<string, string | number | boolean> {
  const clean: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined) continue;
    clean[key] = typeof value === "string" && value.length > 200 ? value.slice(0, 200) : value;
  }
  return clean;
}

/** Make this span active so nested calls inherit it as their parent. */
export async function withSpan<T>(name: string, attributes: SpanAttributes, work: () => Promise<T>): Promise<T> {
  const tracer = await loadTracing();
  if (!tracer) return work();
  const outcome = await tracer.enterSpan(name, async (span) => {
    if (span.isTraced) span.setAttributes(cleanAttributes(attributes));
    try {
      const value = await work();
      if (span.isTraced) span.setStatus({ code: "ok" });
      return { ok: true as const, value };
    } catch (error) {
      if (span.isTraced) {
        span.setStatus({ code: "error" });
        // Exception names and messages can both contain values supplied by callers.
        span.recordException({ name: "Error", message: "operation_failed" });
      }
      return { ok: false as const, error };
    }
  });
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

export function traceQueueSend<T>(destination: "order-imports" | "event-publish" | "event-webhook-retry", work: () => Promise<T>): Promise<T> {
  return withSpan("queue.send", { "messaging.system": "cloudflare-queues", "messaging.destination": destination }, work);
}

export function traceReportWorkflow<T>(operation: "create" | "get" | "status" | "send_event" | "terminate", work: () => Promise<T>): Promise<T> {
  return withSpan(`workflow.binding.${operation}`, { "workflow.name": "sales_report" }, work);
}
