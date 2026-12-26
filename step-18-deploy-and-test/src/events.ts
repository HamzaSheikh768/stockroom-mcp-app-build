import type { Client } from "pg";
import { z } from "zod";
import { forTenant, tenantQuery, type TenantContext } from "./postgres";
import { totalCents } from "./order-integrity";
import type { TenantEnvelope } from "./tenant";
import { pseudonym, traceQueueSend } from "./observability";

// Why: Event payloads are prompts as well as data. Keep them small so a model can
//      act on them without receiving personal details outside the guarded tools.
// Kyun: Event payload prompts bhi hain aur data bhi. Chote rakhte hain taake model
//      guarded tools ke bahar personal details na dekhe.
export const orderCreatedPayloadSchema = z.strictObject({
  orderId: z.string().min(1),
  customerId: z.string().min(1),
  customerName: z.string().min(1),
  total: z.string().regex(/^\d+\.\d{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  createdAt: z.iso.datetime(),
});

export const thresholdPayloadSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  total: z.string().regex(/^\d+\.\d{2}$/),
  threshold: z.string().regex(/^\d+\.\d{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  reachedAt: z.iso.datetime(),
});

export const eventNames = ["order.created", "sales.threshold_reached"] as const;
export type EventName = (typeof eventNames)[number];

export const orderCreatedArgsSchema = z.strictObject({
  customerId: z.string().trim().min(1).max(128).optional(),
});

export const thresholdArgsSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

export const recentEventsInputSchema = z.strictObject({
  eventName: z.enum(eventNames).optional(),
  since: z.iso.datetime().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

export type EventOccurrence = {
  eventId: string;
  timestamp: string;
  data: unknown;
};

type OutboxRow = {
  event_id: string;
  event_name: string;
  occurred_at: string | Date;
  payload: unknown;
};

type StoredEventRow = OutboxRow & { id: string };

export const eventPublishMessageSchema = z.strictObject({
  version: z.literal(1),
  envelope: z.strictObject({
    orgId: z.string().min(1),
    userId: z.string().min(1),
    requestId: z.string().min(1),
  }),
  eventRowId: z.string().regex(/^\d+$/),
});

export type EventPublishMessage = z.infer<typeof eventPublishMessageSchema>;

export const eventRetryMessageSchema = z.strictObject({
  version: z.literal(1),
  envelope: z.strictObject({
    orgId: z.string().min(1),
    userId: z.string().min(1),
    requestId: z.string().min(1),
  }),
  redelivery: z.strictObject({
    subscriptionId: z.string().min(1),
    createdAt: z.number().int(),
    webhookId: z.string().min(1),
    body: z.string().min(1),
    attempts: z.number().int().min(1),
    delayMs: z.number().int().min(1),
  }),
});

export type EventRetryMessage = z.infer<typeof eventRetryMessageSchema>;

/** UTC month window: inclusive start, exclusive end. */
export function monthBounds(month: string): { start: string; end: string } {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Month must be YYYY-MM.");
  const [year, monthNumber] = month.split("-").map(Number);
  if (monthNumber < 1 || monthNumber > 12) throw new Error("Month must be between 01 and 12.");
  const start = new Date(Date.UTC(year, monthNumber - 1, 1));
  const end = new Date(Date.UTC(year, monthNumber, 1));
  return { start: start.toISOString(), end: end.toISOString() };
}

/** Stable one-row-per-month identity for a crossed threshold. */
export function thresholdDedupeKey(month: string, threshold: string): string {
  const [whole = "0", fraction = ""] = threshold.split(".");
  const cents = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  return `${month}:${cents.toString()}`;
}

/** Parse a stored outbox row into the stable occurrence clients deduplicate on. */
export function eventRowToOccurrence(row: OutboxRow): EventOccurrence {
  const schema = row.event_name === "sales.threshold_reached" ? thresholdPayloadSchema : orderCreatedPayloadSchema;
  const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(`Stored ${row.event_name} payload is invalid.`);
  const timestamp = row.occurred_at instanceof Date ? row.occurred_at.toISOString() : new Date(row.occurred_at).toISOString();
  if (!Number.isFinite(Date.parse(timestamp))) throw new Error("Stored event timestamp is invalid.");
  return { eventId: row.event_id, timestamp, data: parsed.data };
}

export type OrderEventInput = {
  orderId: string;
  customerId: string;
  customerName: string;
  total: string;
  createdAt: string;
};

/** Every MCP event ID starts with `evt_`. Deriving the order event ID from the order ID keeps one event per order. */
export function orderEventId(orderId: string): string {
  return `evt_${orderId}`;
}

/** Write the order event and any first threshold crossing in the caller's transaction. */
export async function insertOrderEvents(ctx: TenantContext, client: Client, input: OrderEventInput): Promise<string[]> {
  const month = input.createdAt.slice(0, 7);
  const settings = await tenantQuery<{ currency: string; threshold: string }>(ctx, client,
    "SELECT currency, sales_threshold::text AS threshold FROM sales.company_settings WHERE org_id = $1",
    [ctx.orgId]);
  const currency = settings.rows[0]?.currency ?? "USD";
  const threshold = settings.rows[0]?.threshold ?? "10000.00";
  const orderPayload = orderCreatedPayloadSchema.parse({
    orderId: input.orderId,
    customerId: input.customerId,
    customerName: input.customerName,
    total: input.total,
    currency,
    createdAt: input.createdAt,
  });
  const orderRow = await tenantQuery<{ id: string }>(ctx, client, `
    INSERT INTO sales.event_outbox (org_id, event_id, event_name, dedupe_key, payload, occurred_at)
    VALUES ($1, $2, 'order.created', NULL, $3::jsonb, $4::timestamptz)
    ON CONFLICT (org_id, event_id) DO NOTHING
    RETURNING id::text AS id`,
  [ctx.orgId, orderEventId(input.orderId), JSON.stringify(orderPayload), input.createdAt]);
  const bounds = monthBounds(month);
  const monthly = await tenantQuery<{ total: string }>(ctx, client, `
    SELECT coalesce(sum(item.quantity * item.unit_price), 0)::numeric(20,2)::text AS total
    FROM sales.order_items item
    JOIN sales.orders placed ON placed.org_id = item.org_id AND placed.order_id = item.order_id
    WHERE item.org_id = $1 AND placed.sold_at >= $2::timestamptz AND placed.sold_at < $3::timestamptz`,
  [ctx.orgId, bounds.start, bounds.end]);
  const monthlyTotal = monthly.rows[0]?.total ?? "0.00";
  const ids = orderRow.rows.map((row) => row.id);
  if (totalCents(monthlyTotal) < totalCents(threshold)) return ids;

  const payload = thresholdPayloadSchema.parse({
    month,
    total: monthlyTotal,
    threshold,
    currency,
    reachedAt: input.createdAt,
  });
  const thresholdRow = await tenantQuery<{ id: string }>(ctx, client, `
    INSERT INTO sales.event_outbox (org_id, event_id, event_name, dedupe_key, payload, occurred_at)
    VALUES ($1, $2, 'sales.threshold_reached', $3, $4::jsonb, $5::timestamptz)
    ON CONFLICT (org_id, event_name, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING id::text AS id`,
  [ctx.orgId, `evt_${crypto.randomUUID()}`, thresholdDedupeKey(month, threshold), JSON.stringify(payload), input.createdAt]);
  return [...ids, ...thresholdRow.rows.map((row) => row.id)];
}

/** Enqueue pointers after commit; the queue never carries payloads or secrets. */
export async function publishEventPointers(
  queue: Queue | undefined,
  envelope: TenantEnvelope,
  eventRowIds: string[],
  publishNow?: (eventRowId: string) => Promise<void>,
): Promise<void> {
  if (!queue && !publishNow) return;
  for (const eventRowId of eventRowIds) {
    const message: EventPublishMessage = {
      version: 1,
      envelope: { orgId: envelope.orgId, userId: envelope.userId, requestId: envelope.requestId },
      eventRowId,
    };
    try {
      if (!queue) throw new Error("Event publish queue is not configured.");
      await traceQueueSend("event-publish", () => queue.send(message));
    } catch {
      // The outbox row is the source of truth. If the pointer send fails after
      // commit, mark the row published directly so a committed event is never lost.
      console.warn("event_publish_send_uncertain", { org: pseudonym(envelope.orgId), eventRowId, requestId: envelope.requestId });
      if (publishNow) {
        try {
          await publishNow(eventRowId);
        } catch {
          console.warn("event_publish_fallback_failed", { org: pseudonym(envelope.orgId), eventRowId, requestId: envelope.requestId });
        }
      }
    }
  }
}

/** A retry must never deliver the same event ID twice to one subscription. */
export function isNewDelivery(lastDelivered: string | null, eventId: string): boolean {
  return lastDelivered !== eventId;
}

export type EventPageOptions = {
  orgId: string;
  connectionString: string;
  viaHyperdrive?: boolean;
  eventName: EventName;
  cursor: string | null;
  limit: number;
  since?: string;
  customerId?: string;
  month?: string;
};

/** Read one bounded page from the company's published outbox for poll, push or webhook checks. */
export async function readEventPage(options: EventPageOptions): Promise<{
  events: Array<EventOccurrence & { id: string }>;
  cursor: string | null;
  hasMore: boolean;
  truncated: boolean;
}> {
  const parseCursor = (): string | null => {
    if (options.cursor === null) return null;
    try {
      if (!/^\d+$/.test(options.cursor)) return null;
      BigInt(options.cursor);
      return options.cursor;
    } catch {
      return null;
    }
  };
  const cursor = parseCursor();
  const truncated = options.cursor !== null && cursor === null;
  if (truncated) return { events: [], cursor: null, hasMore: false, truncated: true };

  const context: TenantContext = {
    orgId: options.orgId,
    connectionString: options.connectionString,
    viaHyperdrive: options.viaHyperdrive,
    onError: (error) => console.warn("event_page_database_error", {
      org: pseudonym(options.orgId),
      category: "database_error",
    }),
  };
  const rows = await forTenant(context, async (client) => {
    const result = await tenantQuery<StoredEventRow>(context, client, `
      SELECT id::text AS id, event_id, event_name, occurred_at::text AS occurred_at, payload::text AS payload
      FROM sales.event_outbox
      WHERE org_id = $1 AND published_at IS NOT NULL AND event_name = $2
        AND ($3::bigint IS NULL OR id > $3::bigint)
        AND ($4::timestamptz IS NULL OR occurred_at >= $4::timestamptz)
        AND ($5::text IS NULL OR payload->>'customerId' = $5)
        AND ($6::text IS NULL OR payload->>'month' = $6)
      ORDER BY id
      LIMIT $7`,
    [options.orgId, options.eventName, cursor, options.since ?? null, options.customerId ?? null, options.month ?? null, options.limit + 1]);
    return result.rows;
  });
  const hasMore = rows.length > options.limit;
  const page = hasMore ? rows.slice(0, options.limit) : rows;
  return {
    events: page.map((row) => ({ id: row.id, ...eventRowToOccurrence(row) })),
    cursor: page.length ? page[page.length - 1].id : cursor,
    hasMore,
    truncated: false,
  };
}

export type RecentEventOptions = Omit<EventPageOptions, "cursor" | "eventName"> & { eventName?: EventName };

/** Read recent published events for clients that do not support the Events extension. */
export async function readRecentEvents(options: RecentEventOptions): Promise<Array<EventOccurrence & { name: string }>> {
  const context: TenantContext = {
    orgId: options.orgId,
    connectionString: options.connectionString,
    viaHyperdrive: options.viaHyperdrive,
    onError: (error) => console.warn("recent_events_database_error", {
      org: pseudonym(options.orgId),
      category: "database_error",
    }),
  };
  return await forTenant(context, async (client) => {
    const result = await tenantQuery<StoredEventRow>(context, client, `
      SELECT id::text AS id, event_id, event_name, occurred_at::text AS occurred_at, payload::text AS payload
      FROM sales.event_outbox
      WHERE org_id = $1 AND published_at IS NOT NULL
        AND ($2::text IS NULL OR event_name = $2)
        AND ($3::timestamptz IS NULL OR occurred_at >= $3::timestamptz)
      ORDER BY id DESC
      LIMIT $4`,
    [options.orgId, options.eventName ?? null, options.since ?? null, options.limit]);
    return result.rows.reverse().map((row) => ({ name: row.event_name, ...eventRowToOccurrence(row) }));
  });
}

/** Mark published rows so every delivery mode sees the same committed event set. */
export async function markEventsPublished(ctx: TenantContext, client: Client, throughRowId: string): Promise<number> {
  const result = await tenantQuery(ctx, client,
    "UPDATE sales.event_outbox SET published_at = clock_timestamp() WHERE org_id = $1 AND id <= $2::bigint AND published_at IS NULL",
    [ctx.orgId, throughRowId]);
  return result.rowCount ?? 0;
}

/** Load unpublished outbox rows during scheduled recovery. */
export async function pendingEventRows(ctx: TenantContext, client: Client, limit: number): Promise<StoredEventRow[]> {
  const result = await tenantQuery<StoredEventRow>(ctx, client, `
    SELECT id::text AS id, event_id, event_name, occurred_at::text AS occurred_at, payload::text AS payload
    FROM sales.event_outbox
    WHERE org_id = $1 AND published_at IS NULL
    ORDER BY id
    LIMIT $2`,
  [ctx.orgId, limit]);
  return result.rows;
}

/** Load one unpublished event row for the publish queue. */
export async function pendingEventRow(ctx: TenantContext, client: Client, eventRowId: string): Promise<StoredEventRow | undefined> {
  const result = await tenantQuery<StoredEventRow>(ctx, client, `
    SELECT id::text AS id, event_id, event_name, occurred_at::text AS occurred_at, payload::text AS payload
    FROM sales.event_outbox
    WHERE org_id = $1 AND id = $2::bigint AND published_at IS NULL`,
  [ctx.orgId, eventRowId]);
  return result.rows[0];
}
