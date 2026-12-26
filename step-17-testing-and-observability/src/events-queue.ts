import {
  eventPublishMessageSchema,
  eventRetryMessageSchema,
  markEventsPublished,
  pendingEventRow,
  pendingEventRows,
} from "./events";
import { makeEventsExtension } from "./events-extension";
import { databaseErrorCategory, forTenant, safeErrorDetail, type TenantContext } from "./postgres";
import { storedRoute, type ImportBindings } from "./order-import";
import type { TenantEnvelope } from "./tenant";
import { pseudonym } from "./observability";

// Why: The queue is the durable driver. A tool never waits for a subscriber,
//      and a retry can run long after the request that created the event.
// Kyun: Queue durable driver hai. Tool subscriber ka intezaar nahi karta,
//      aur retry bahut baad chal sakta hai.

export const EVENT_PUBLISH_QUEUE = "learn-mcp-step-17-event-publish";
export const EVENT_PUBLISH_DLQ = "learn-mcp-step-17-event-publish-dlq";
export const EVENT_WEBHOOK_RETRY_QUEUE = "learn-mcp-step-17-event-webhook-retry";
export const EVENT_WEBHOOK_RETRY_DLQ = "learn-mcp-step-17-event-webhook-retry-dlq";

type EventBindings = ImportBindings & {
  COMPANY_EVENTS: DurableObjectNamespace;
  EVENT_WEBHOOK_RETRY_QUEUE: Queue;
};

const logTenant = (orgId: string) => `org:${pseudonym(orgId)}`;

function dbContext(orgId: string, connectionString: string, viaHyperdrive: boolean): TenantContext {
  return {
    orgId,
    connectionString,
    viaHyperdrive,
    onError: (error) => console.warn("event_queue_database_error", {
      tenant: logTenant(orgId),
      category: databaseErrorCategory(error),
      detail: safeErrorDetail(error),
    }),
  };
}

async function stillMember(env: EventBindings, envelope: TenantEnvelope): Promise<boolean> {
  const membership = await env.AUTH_DB.prepare(
    "SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
  ).bind(envelope.userId, envelope.orgId).first<{ role: string }>();
  return membership?.role === "member" || membership?.role === "admin";
}

async function publishOne(message: unknown, env: EventBindings): Promise<boolean> {
  const parsed = eventPublishMessageSchema.safeParse(message);
  if (!parsed.success) return false;
  const envelope = parsed.data.envelope;
  if (!await stillMember(env, envelope)) {
    console.warn("event_publish_refused", { tenant: logTenant(envelope.orgId), requestId: envelope.requestId });
    return false;
  }
  const route = await storedRoute(envelope.orgId, env);
  if (!route) throw new Error("Tenant database route unavailable.");
  const context = dbContext(envelope.orgId, route.connectionString, route.viaHyperdrive);
  const row = await forTenant(context, (client) => pendingEventRow(context, client, parsed.data.eventRowId));
  if (!row) return false;
  // A removal between reading the outbox row and publishing it must still stop delivery.
  if (!await stillMember(env, envelope)) {
    console.warn("event_publish_refused", { tenant: logTenant(envelope.orgId), requestId: envelope.requestId });
    return false;
  }
  await forTenant(context, (client) => markEventsPublished(context, client, row.id));
  return true;
}

async function recoverEventsForCompany(orgId: string, env: EventBindings): Promise<void> {
  const route = await storedRoute(orgId, env);
  if (!route) return;
  const context = dbContext(orgId, route.connectionString, route.viaHyperdrive);
  const rows = await forTenant(context, (client) => pendingEventRows(context, client, 50));
  if (!rows.length) return;
  await forTenant(context, (client) => markEventsPublished(context, client, rows[rows.length - 1].id));
  console.warn("event_publish_recovered", { tenant: logTenant(orgId), count: rows.length });
}

/** Scheduled safety net: publish committed outbox rows when a post-commit enqueue failed. */
export async function recoverEvents(env: EventBindings): Promise<void> {
  // Scheduled recovery has no initiating user. Its service identity is restricted here to
  // publishing already-committed outbox rows; it cannot create business events or subscriptions.
  const serviceIdentity = "step17-event-outbox-recovery";
  // The auth DB does not store outbox state; scan known tenant routes and also
  // include shared-tier companies by falling back to any company with members.
  const routed = (await env.AUTH_DB.prepare("SELECT organizationId AS org_id FROM tenantDatabase").all<{ org_id: string }>()).results ?? [];
  const memberOrgs = (await env.AUTH_DB.prepare("SELECT DISTINCT organizationId AS org_id FROM member").all<{ org_id: string }>()).results ?? [];
  const companies = [...new Set([...routed.map((row) => row.org_id), ...memberOrgs.map((row) => row.org_id)])];
  console.log("event_recovery_service", { identity: serviceIdentity, companyCount: companies.length });
  for (const orgId of companies) {
    try {
      await recoverEventsForCompany(orgId, env);
    } catch {
      console.warn("event_publish_recovery_failed", { tenant: logTenant(orgId) });
    }
  }
}

async function retryOne(message: unknown, env: EventBindings): Promise<boolean> {
  const parsed = eventRetryMessageSchema.safeParse(message);
  if (!parsed.success) return false;
  const envelope = parsed.data.envelope;
  if (!await stillMember(env, envelope)) {
    console.warn("event_webhook_refused", { tenant: logTenant(envelope.orgId), subscriptionId: parsed.data.redelivery.subscriptionId });
    return false;
  }
  const route = await storedRoute(envelope.orgId, env);
  if (!route) throw new Error("Tenant database route unavailable.");
  const extension = makeEventsExtension({ bindings: env, envelope, database: route });
  await extension.redeliver(parsed.data.redelivery);
  return true;
}

export async function consumeEventBatch(batch: MessageBatch<unknown>, env: EventBindings): Promise<void> {
  for (const item of batch.messages) {
    try {
      if (batch.queue === EVENT_PUBLISH_QUEUE || batch.queue === EVENT_PUBLISH_DLQ) {
        if (batch.queue === EVENT_PUBLISH_DLQ) {
          const parsed = eventPublishMessageSchema.safeParse(item.body);
          console.warn("event_publish_exhausted", {
            tenant: parsed.success ? logTenant(parsed.data.envelope.orgId) : "unknown",
            eventRowId: parsed.success ? parsed.data.eventRowId : "unknown",
          });
        } else {
          await publishOne(item.body, env);
        }
      } else if (batch.queue === EVENT_WEBHOOK_RETRY_QUEUE || batch.queue === EVENT_WEBHOOK_RETRY_DLQ) {
        if (batch.queue === EVENT_WEBHOOK_RETRY_DLQ) {
          const parsed = eventRetryMessageSchema.safeParse(item.body);
          console.warn("event_webhook_retry_exhausted", {
            tenant: parsed.success ? logTenant(parsed.data.envelope.orgId) : "unknown",
            subscriptionId: parsed.success ? parsed.data.redelivery.subscriptionId : "unknown",
          });
        } else {
          await retryOne(item.body, env);
        }
      } else {
        console.warn("event_queue_unhandled", { queue: batch.queue });
      }
      item.ack();
    } catch (error) {
      console.warn("event_queue_message_retry", {
        queue: batch.queue,
        category: "delivery_failed",
      });
      item.retry({ delaySeconds: 30 });
    }
  }
}
