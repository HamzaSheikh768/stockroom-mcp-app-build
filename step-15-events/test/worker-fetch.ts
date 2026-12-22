import { env } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import productionWorker from "../src/index";

// Why: Direct Worker tests need a Cloudflare ExecutionContext argument.
// Kyun: Direct Worker tests ko Cloudflare ExecutionContext argument chahiye.
// Does: Calls the Worker with a local context; these tests do not start report runs.
// Kya karta hai: Worker ko local context se chalata hai; ye tests report run start nahi karte.
// If removed: The direct Worker calls fail the fetch signature check.
// Agar hata dein: Direct Worker calls fetch signature check mein fail hoti hain.
export function fetchWorker(request: Request): Promise<Response> {
  return productionWorker.fetch(request as Parameters<typeof productionWorker.fetch>[0], env, createExecutionContext());
}
