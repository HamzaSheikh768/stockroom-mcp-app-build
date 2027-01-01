import type { McpServer } from "@modelcontextprotocol/server";
import {
  EventsExtension,
  WEBHOOK_SUBSCRIPTION_ID_HEADER,
  type CheckContext,
  type EventResult,
  type WebhookSender,
  type WebhookSubscriptionRecord,
} from "@modelcontextprotocol/server/ext/events";
import { z } from "zod";
import { untrustedData } from "./untrusted-data";
import { traceQueueSend } from "./observability";
import { companyEventsStore, type CompanyEventsApi } from "./company-events";
import {
  eventNames,
  isNewDelivery,
  orderCreatedArgsSchema,
  orderCreatedPayloadSchema,
  readEventPage,
  readRecentEvents,
  recentEventsInputSchema,
  thresholdArgsSchema,
  thresholdPayloadSchema,
  type EventName,
  type EventRetryMessage,
} from "./events";
import { getCompanyEvents, type TenantContext, type TenantDatabaseRoute, type TenantEnvelope } from "./tenant";

// Why: Events is an experimental SDK API. One extension instance serves all event
//      types on one request, but it closes over the verified company so no call
//      can read another company's outbox or subscription store.
// Kyun: Events SDK experimental hai. Ek extension instance ek request ke saare
//      event types serve karta hai, par verified company se band hota hai.

type EventsBindings = Pick<Env, "AUTH_DB" | "COMPANY_EVENTS" | "EVENT_WEBHOOK_RETRY_QUEUE">;

export type MakeEventsOptions = {
  bindings: EventsBindings;
  envelope: TenantEnvelope;
  database?: TenantDatabaseRoute | null;
};

const webhookTtlMs = 15 * 60 * 1000;
const pollTtlMs = 5 * 60 * 1000;
const nextPollMs = 30_000;
const ownerPrefix = (orgId: string) => `org:${encodeURIComponent(orgId)}:user:`;

function eventIdFromBody(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed === "object" && parsed !== null && "eventId" in parsed) {
      const eventId = (parsed as { eventId: unknown }).eventId;
      return typeof eventId === "string" && eventId ? eventId : null;
    }
  } catch {
    return null;
  }
  return null;
}

function userIdFromPrincipal(principal: string, orgId: string): string | null {
  const prefix = ownerPrefix(orgId);
  if (!principal.startsWith(prefix)) return null;
  try {
    const userId = decodeURIComponent(principal.slice(prefix.length));
    return userId ? userId : null;
  } catch {
    return null;
  }
}

/** The SDK rejects unsafe URLs when a subscription starts; the sender must still refuse them. */
function isPublicWebhookUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (host.includes("%") || host === "::" || host === "::1") return false;
  if (/^f[cd][0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)) return false;

  let ipv4 = host;
  const mapped = host.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) ipv4 = mapped[1];
  const octets = ipv4.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!octets) return true;
  const [a, b, c, d] = octets.slice(1).map(Number);
  if ([a, b, c, d].some((part) => part > 255)) return false;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) ||
    (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) ||
    (a === 198 && b === 18) || (a === 198 && b === 19) ||
    (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
}

async function stillMember(options: MakeEventsOptions, userId: string): Promise<boolean> {
  const membership = await options.bindings.AUTH_DB.prepare(
    "SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
  ).bind(userId, options.envelope.orgId).first<{ role: string }>();
  return membership?.role === "member" || membership?.role === "admin";
}

export function makeWebhookSender(options: MakeEventsOptions, store: CompanyEventsApi): WebhookSender {
  return async ({ url, headers, body, signal }) => {
    if (!isPublicWebhookUrl(url)) return { status: 410, body: "webhook target refused" };
    const subscriptionId = headers[WEBHOOK_SUBSCRIPTION_ID_HEADER];
    const record: WebhookSubscriptionRecord | undefined = subscriptionId ? await store.getSubscription(subscriptionId) : undefined;
    if (!record) return { status: 410, body: "subscription no longer exists" };
    const userId = userIdFromPrincipal(record.principal, options.envelope.orgId);
    if (!userId || !await stillMember(options, userId)) return { status: 410, body: "subscription no longer authorized" };

    const eventId = eventIdFromBody(body);
    if (subscriptionId && eventId && !isNewDelivery(await store.lastDelivered(subscriptionId), eventId)) {
      return { status: 200, body: "duplicate event ignored" };
    }
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { ...headers },
        body,
        signal,
        // Never follow a redirect to an endpoint the SDK did not validate.
        redirect: "manual",
      });
      // A webhook target controls its response body; do not return or log it.
      await response.body?.cancel().catch(() => {});
      if (response.ok && subscriptionId && eventId) await store.markDelivered(subscriptionId, eventId);
      return { status: response.status, body: response.ok ? "delivered" : "webhook request failed" };
    } catch {
      return { error: signal.aborted ? "timeout" : "connection_refused" };
    }
  };
}

async function enqueueRetry(
  options: MakeEventsOptions,
  store: CompanyEventsApi,
  redelivery: EventRetryMessage["redelivery"],
): Promise<void> {
  const record = await store.getSubscription(redelivery.subscriptionId);
  const userId = record ? userIdFromPrincipal(record.principal, options.envelope.orgId) : null;
  const message: EventRetryMessage = {
    version: 1,
    envelope: {
      orgId: options.envelope.orgId,
      userId: userId ?? options.envelope.userId,
      requestId: options.envelope.requestId,
    },
    redelivery: {
      subscriptionId: redelivery.subscriptionId,
      createdAt: redelivery.createdAt,
      webhookId: redelivery.webhookId,
      body: redelivery.body,
      attempts: redelivery.attempts,
      delayMs: redelivery.delayMs,
    },
  };
  const delaySeconds = Math.max(1, Math.ceil(redelivery.delayMs / 1000));
  await traceQueueSend("event-webhook-retry", () => options.bindings.EVENT_WEBHOOK_RETRY_QUEUE.send(message, { delaySeconds }));
}

function makeCheck<S extends z.ZodTypeAny, P extends z.ZodTypeAny>(
  options: MakeEventsOptions,
  name: EventName,
  argsSchema: S,
  payloadSchema: P,
): (ctx: CheckContext, args: z.output<S>, cursor: string | null) => Promise<EventResult<z.input<P>>> {
  return async (ctx, args, cursor) => {
    const prefix = ownerPrefix(options.envelope.orgId);
    if (ctx.principal && !ctx.principal.startsWith(prefix)) {
      throw new Error("Event subscription principal does not belong to this company.");
    }
    const parsed = argsSchema.safeParse(args ?? {});
    if (!parsed.success) throw new Error("Event subscription arguments are invalid for this company.");
    if (!options.database) return { events: [], cursor: null, hasMore: false, truncated: true };

    const rawArgs = parsed.data as Record<string, unknown>;
    const limit = Math.min(Math.max(ctx.maxEvents ?? 100, 1), 1000);
    const since = typeof ctx.maxAgeMs === "number" && Number.isFinite(ctx.maxAgeMs)
      ? new Date(Date.now() - ctx.maxAgeMs).toISOString()
      : undefined;
    const page = await readEventPage({
      orgId: options.envelope.orgId,
      connectionString: options.database.connectionString,
      viaHyperdrive: options.database.viaHyperdrive,
      eventName: name,
      cursor,
      limit,
      since,
      customerId: name === "order.created" && typeof rawArgs.customerId === "string" ? rawArgs.customerId : undefined,
      month: name === "sales.threshold_reached" && typeof rawArgs.month === "string" ? rawArgs.month : undefined,
    });
    return {
      events: page.events.map((event) => ({
        eventId: event.eventId,
        timestamp: event.timestamp,
        data: payloadSchema.parse(event.data) as z.input<P>,
      })),
      cursor: page.cursor,
      hasMore: page.hasMore,
      truncated: page.truncated,
      nextPollMs,
    };
  };
}

/** The Events SDK owns discovery, poll, push, subscribe and webhook signing. */
export function makeEventsExtension(options: MakeEventsOptions): EventsExtension {
  const principal = `${ownerPrefix(options.envelope.orgId)}${encodeURIComponent(options.envelope.userId)}`;
  const store = companyEventsStore(options.bindings.COMPANY_EVENTS, options.envelope.orgId);
  const extension = new EventsExtension({
    webhookTtlMs,
    webhookStore: store,
    webhookSender: makeWebhookSender(options, store as unknown as CompanyEventsApi),
    webhookRetryQueue: async (redelivery) => enqueueRetry(options, store as unknown as CompanyEventsApi, redelivery),
    getPrincipal: () => principal,
    pollSubscriptionTtlMs: pollTtlMs,
    defaultNextPollMs: nextPollMs,
    checkIntervalMs: nextPollMs,
    onerror: () => console.warn("events_extension_error", { category: "extension_failed" }),
  });

  extension.registerEvent("order.created", {
    description: "A committed sales order for this company. Payload has IDs, total and display name, never email or notes.",
    inputSchema: orderCreatedArgsSchema,
    payloadSchema: orderCreatedPayloadSchema,
    check: makeCheck(options, "order.created", orderCreatedArgsSchema, orderCreatedPayloadSchema),
  });
  extension.registerEvent("sales.threshold_reached", {
    description: "The company's monthly sales total first crossed its configured threshold in a UTC month. A model can react by calling start_sales_report and showing the task-status widget.",
    inputSchema: thresholdArgsSchema,
    payloadSchema: thresholdPayloadSchema,
    check: makeCheck(options, "sales.threshold_reached", thresholdArgsSchema, thresholdPayloadSchema),
  });
  return extension;
}

const recentEventsOutput = z.object({
  events: z.array(z.strictObject({
    eventId: z.string(),
    name: z.enum(eventNames),
    timestamp: z.iso.datetime(),
    data: z.record(z.string(), z.unknown()),
  })),
});

/** Why: Clients read the text content; IDs and payload fields must be visible there, not only in structuredContent. */
export function recentEventsText(events: z.infer<typeof recentEventsOutput>["events"]): string {
  if (!events.length) return "No published events yet.";
  const lines = events.map((event) => {
    const fields = Object.entries(event.data).map(([key, value]) => `${JSON.stringify(key)}=${JSON.stringify(value)}`).join(", ");
    return `- eventId: ${event.eventId} · name: ${event.name} · timestamp: ${event.timestamp}${fields ? ` · ${fields}` : ""}`;
  });
  return untrustedData([`Found ${events.length} recent event${events.length === 1 ? "" : "s"}.`, ...lines].join("\n"));
}

/** A plain tool for clients that do not implement the Events extension yet. */
export function registerEventFallbackTool(server: McpServer, tenant: TenantContext, database: TenantDatabaseRoute): void {
  server.registerTool("list_recent_events", {
    title: "List recent business events",
    description: "List recent order.created and sales.threshold_reached events for the selected company. Use this when the client cannot subscribe to MCP Events. After a sales.threshold_reached event, start_sales_report can create a report task and task-status can show it in a widget.",
    inputSchema: recentEventsInputSchema,
    outputSchema: recentEventsOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { cacheScope: "private" },
  }, async (input) => {
    const parsed = recentEventsInputSchema.parse(input);
    const events = await readRecentEvents({
      orgId: tenant.orgId,
      connectionString: database.connectionString,
      viaHyperdrive: database.viaHyperdrive,
      eventName: parsed.eventName,
      since: parsed.since,
      limit: parsed.limit ?? 20,
    });
    const output = recentEventsOutput.parse({ events });
    return {
      content: [{ type: "text", text: recentEventsText(output.events) }],
      structuredContent: output,
    };
  });
}
