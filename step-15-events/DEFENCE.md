# Step 15 project defence — DEFENCE.md

> These are talking points and descriptions, not a script. Speak naturally in your own words, don't read this aloud.

## Before recording

- [x] Code committed, tagged `step-15-done` and pushed, so the files match your fork.
- [x] Claude (Nova Tech) and ChatGPT (Event Retail) connected to `learn-mcp-step-15`.
- [x] Editor open with the files you will point at:
  - `src/events-extension.ts`, `src/events.ts`, `src/sales.ts`, `src/company-events.ts`, `src/events-queue.ts`, `src/index.ts`, `src/tenant.ts`, `src/postgres.ts`
  - `db/migrations/025_events.sql`, `db/migrations/026_event_outbox_sequence_grant.sql`, `test/events.test.ts`
- [x] One event response ready to show: Nova Tech's `evt_f9415737-7231-419c-a992-fe6b0414163b` (`order.created`) or Event Retail's own 4 events.
- [x] Know the exact flow you will follow: order → outbox → queue → `list_recent_events`.

---

## It works (under 1 minute)

Show the deployed Worker doing the job in a real client.

- In **Claude (Nova Tech)**, call `list_recent_events` and show `eventId: evt_f9415737-7231-419c-a992-fe6b0414163b`, `name: order.created`, and `orderId=f9415737-7231-419c-a992-fe6b0414163b`. This event was created when `create_order` saved order `f9415737…`.
- In **ChatGPT (Event Retail)**, call `list_recent_events` and show its own events (3 `order.created` + 1 `sales.threshold_reached`). Point out that Nova Tech's event is **not** there.
- Say: Claude and ChatGPT do not declare full MCP Events delivery yet, so both use the plain fallback tool `list_recent_events`, which reads the same published outbox that an Events-capable client would receive by poll, push or webhook.

**Files touched in this part:** `src/events-extension.ts` (registers `list_recent_events` and the Events extension), `src/events.ts` (reads the outbox).

---

## One tool end to end: create_order and its event (about 1.5 minutes)

Follow one tool call from input to database and back to the model. This is the main section; spend the most time here.

### AI-written code and files (short descriptions)

| File | What the AI wrote / what it does |
| --- | --- |
| `src/index.ts` | Worker entry. Creates the MCP server, resolves auth and tenant context from the verified token, wires the Events extension, and exports queue/scheduled handlers. |
| `src/tenant.ts` | Tenant helpers: derives company/user key prefixes and the per-company Durable Object name `org:<orgId>:events` from verified IDs. |
| `src/sales.ts` | `prepare_order` and `create_order` schemas, input checks, signed total/integrity checks, idempotency, and the Neon transaction that saves the order. |
| `src/order-integrity.ts` | Computes order totals in cents and signs the reviewed total (`integrityToken`) so `create_order` knows the user reviewed that exact total. |
| `src/events.ts` | Event payload schemas, `orderEventId`, `insertOrderEvents` (writes outbox rows in the same transaction), `readRecentEvents` / `readEventPage`, queue pointer schema and dedupe helpers. |
| `src/events-queue.ts` | Queue consumer for outbox pointers: re-checks membership, marks `published_at`, handles retry/DLQ, and scheduled recovery for unpublished rows. |
| `src/company-events.ts` | One Durable Object per company storing subscriptions, cursors, last-delivered event IDs and threshold state; refuses principals outside the verified company. |
| `src/events-extension.ts` | Wires the SDK `EventsExtension` (`events/list`, poll, stream, subscribe, webhook verification/HMAC) and registers the `list_recent_events` fallback with text output. |
| `src/postgres.ts` | Neon access through Hyperdrive, tenant context and tenant-scoped query helper with RLS tenant setting; redacted DB error logging. |
| `db/migrations/025_events.sql` | Creates `sales.event_outbox`, its row-level security policy, indexes and table grants. |
| `db/migrations/026_event_outbox_sequence_grant.sql` | Grants `USAGE, SELECT` on `sales.event_outbox_id_seq` to `stockroom_connector` so the connector role can insert outbox rows. |
| `test/events.test.ts` | 17 tests: payload contracts, isolation, dedupe, month bounds, outbox reads/inserts, queue pointers, `evt_` prefix and fallback text. |

### Walkthrough flow

1. **Input schema.** `create_order` is defined in `src/sales.ts`. Its Zod schema requires the order inputs plus `reviewedTotal`, `integrityToken` and `idempotencyKey` returned by `prepare_order`. Mention that `orgId` is not an input.
2. **Auth and tenant context.** In `src/index.ts`, the request is authenticated and the tenant context is resolved from the verified token. The company ID and user ID come from the verified session/membership, never from the model's arguments.
3. **Review and integrity.** `prepare_order` computes the total and signs it into `integrityToken`. `create_order` checks `reviewedTotal` matches the signed token, and `idempotencyKey` prevents a duplicate save on retry. (This is the explicit-review pattern from earlier steps.)
4. **One transaction writes order + event.** Inside `create_order`, the order row is inserted and `insertOrderEvents` in `src/events.ts` runs on the same transaction/client:
   - `sales.orders` row is written.
   - `sales.event_outbox` row is inserted with `event_id = evt_<orderId>` (`orderEventId`), `event_name = 'order.created'`, JSON payload `{orderId, customerId, customerName, total, currency, createdAt}`, `occurred_at`.
   - If monthly total crosses the company's `salesThreshold`, one `sales.threshold_reached` row is inserted with an `evt_<uuid>` ID and dedupe key `YYYY-MM:thresholdCents`.
   - The payload has IDs, name and total only — no email, address or notes.
   - Because it is one transaction, a rolled-back order never produces an event.
5. **Publish pointer.** After commit, a queue message goes to `learn-mcp-step-15-event-publish` carrying only the tenant envelope and `eventRowId`, not the payload. The consumer in `src/events-queue.ts` re-checks membership and sets `published_at`. If the post-commit send fails, inline fallback/scheduled recovery marks committed rows published so nothing is lost.
6. **What the model sees.** `list_recent_events` (or an Events-aware client subscribing via the extension) reads published rows through `readEventPage` / `readRecentEvents` in `src/events.ts`, scoped to the caller's company. `recentEventsText` in `src/events-extension.ts` puts `eventId`, `name`, timestamp and `orderId` in the text response, with the same data in structured content.

**One-line summary you can say:** "The order and its event commit together in Neon, a queue publishes the pointer without blocking `create_order`, and the reading path only returns rows for the tenant from the verified token."

---

## Option A: `list_recent_events`

Use this if you want the simpler, shorter walkthrough.

- **File:** `src/events-extension.ts` — `server.registerTool("list_recent_events", …)`.
- **Input:** bounded Zod schema `recentEventsInputSchema` in `src/events.ts` (`eventName`, `customerId`, `month`/date filters, `limit`, `cursor`); no company ID field.
- **Tenant:** company comes from the verified token's tenant context (`src/index.ts` → `src/tenant.ts`).
- **Read:** `readEventPage` / `readRecentEvents` query `sales.event_outbox` with `tenantQuery`, the `org_id` predicate and `published_at IS NOT NULL`; RLS in `025_events.sql` backs it.
- **Output:** `recentEventsText` returns readable lines with `eventId`, `name`, timestamp, `orderId` etc. in text content, plus `structuredContent`; `cacheScope: "private"`.
- **Test:** `test/events.test.ts` covers the fallback input bound, tenant-scoped outbox reads and fallback text IDs.

---

## Option B: `create_order`

Use this if you want the write path and event creation in one story.

- **File:** `src/sales.ts` — `prepare_order` / `create_order` and the transaction.
- **AI code involved:** `src/order-integrity.ts` (total validation and signed token), `src/events.ts` (`insertOrderEvents` outbox insert), `src/events-queue.ts` (publish pointer), `src/postgres.ts` (tenant query/RLS).
- **Flow:** schema + review token + idempotency key → tenant context from verified token → one transaction writes order + outbox row(s) → pointer queue marks `published_at` → event readable by `list_recent_events`.
- **Key guarantee:** rolled-back order produces no event; retry with the same `idempotencyKey` does not create a second order or event because the outbox has `UNIQUE (org_id, event_id)` and `ON CONFLICT DO NOTHING`.
- **Test:** `test/events.test.ts` covers event payload contracts, `evt_` ID prefix, tenant-scoped inserts and pointer-only queue messages.

---

## One tenant-isolation decision (about 1 minute)

**Decision:** One Durable Object per company, `org:<orgId>:events`, plus tenant-scoped outbox reads.

Talk through these three points:

1. **Where the company comes from.** The company is resolved from the verified token/membership on every request, never from tool input. Tools never accept `orgId`/`companyId` as an argument. The Durable Object name and key prefixes are built from that verified org ID in `src/tenant.ts`.
2. **What stops another company's data coming back.**
   - **Database:** queries use the tenant predicate and row-level security (`tenantQuery` in `src/postgres.ts`; policy in `db/migrations/025_events.sql`).
   - **Durable Object:** subscriptions live under the company's own `org:<orgId>:events` object; `src/company-events.ts` refuses a principal outside the verified company prefix before writing or reading.
   - **Delivery:** webhook delivery and retries re-check membership; a removed or demoted user is refused instead of receiving company events.
3. **Which test and live proof prove it.**
   - Tests in `test/events.test.ts`: "never exposes one company's subscription to another company", "refuses a webhook subscription whose principal belongs to another company", "accepts tenant-scoped event outbox inserts and reads".
   - Live: Nova Tech's `evt_f9415737-7231-419c-a992-fe6b0414163b` did not appear in Event Retail's `list_recent_events`; Nova Tech did not see Event Retail's events either.

**Trade-off in your own words:** one company object makes subscribing and company-wide fan-out simple, but it stores every member's subscriptions for that company, so the verified-principal guard and membership re-check are what keep tenants apart.

---

## One change you made, or would make (about 1 minute)

Pick **one** real change and explain what was wrong, what you changed, and why it mattered.

- **Fallback text hid event IDs.** `list_recent_events` returned only "Found 1 recent event." — the event ID existed only in `structuredContent`, so the model couldn't see it. Change: `recentEventsText` in `src/events-extension.ts` now lists `eventId`, `name`, timestamp and payload fields in the text content; added the test "shows event IDs and order IDs in the fallback tool text, not only in structured content".
- **`create_order` failed on the outbox sequence.** `prepare_order` worked but `create_order` returned "The order could not be saved". Cause: step 6's migration revoked all sequence privileges from `stockroom_connector`, and the new `bigserial` outbox ID needed `USAGE` on `sales.event_outbox_id_seq`. Change: added and applied `026_event_outbox_sequence_grant.sql`, verified with `has_sequence_privilege()`, and kept internal DB detail in logs only.
- **Event IDs and currency.** Changed new event IDs from `ord_`/`thr_` to `evt_` (`evt_<orderId>` and `evt_<uuid>`) and took `currency` from `sales.company_settings` instead of hardcoding `"USD"`; updated tests and `NOTES.md`.

Say why it mattered: correctness of the event contract, a model-visible ID, or not losing order writes.

---

## Likely follow-up questions

- **Why a transactional outbox instead of sending events inside the tool call?** The order and event commit atomically; a queue means slow subscribers never delay `create_order`; a rolled-back order creates no event; scheduled recovery handles failed sends.
- **How do you prevent duplicate delivery?** Stable event IDs (`evt_<orderId>`, `evt_<uuid>`), `UNIQUE (org_id, event_id)` with `ON CONFLICT DO NOTHING`, `lastDelivered` stored per subscription, and threshold dedupe key `YYYY-MM:thresholdCents`.
- **Why one Durable Object per company?** One fan-out point for company-level events; simpler than an index of users plus per-user objects. The guard is that only the company's verified principals can use that object.
- **What if a user is removed after subscribing?** Membership is re-checked before consequential actions and before webhook delivery/retry; if they are no longer a member, delivery stops and records a clear reason.
- **Why not keep events in KV or Worker memory?** Worker memory does not survive requests and KV can be stale; the outbox in Neon is the committed source of truth for poll, push, webhook and the fallback tool.
- **Where is the Events extension implemented?** `src/events-extension.ts` uses `EventsExtension` from `@modelcontextprotocol/server` (pinned because it is experimental) and exposes `list_recent_events` as a fallback for clients without Events support.
- **What happens on a duplicate `create_order` retry?** The `idempotencyKey` returns the first result and the outbox unique key prevents a second event for the same order.

---

## Words to use correctly

| Term | Use it like this |
| --- | --- |
| **Company / tenant / organisation** | The customer company whose data is separated. The company comes from the verified token, never from tool input. |
| **Tenant envelope** | The `orgId`, `userId` and `requestId` carried in background queue/event messages so handlers know who the work is for and re-check rights. |
| **Verified token / session** | The signed-in user's authentication token; the source of the company and user identity. |
| **Tenant context** | The per-request object containing the verified company/user and DB access helper. |
| **Row-level security (RLS)** | PostgreSQL policy on tables that restricts rows to the current company; the server sets the tenant per transaction. |
| **`tenantQuery`** | The server helper that runs a query inside the tenant context with the org predicate/RLS setting. |
| **Transactional outbox** | Writing the business change and the event row in the same database transaction, then publishing from the outbox afterwards. |
| **Outbox / `sales.event_outbox`** | The Neon table holding event rows until they are published. |
| **Published (`published_at`)** | Set by the queue consumer after the event is handed to delivery, so all reading paths see the same committed set. |
| **Event ID (`evt_…`)** | Stable unique ID for an occurrence: `evt_<orderId>` for `order.created`, `evt_<uuid>` for `sales.threshold_reached`. |
| **Dedupe / dedupe key** | Preventing repeats: unique event ID for delivery, `YYYY-MM:thresholdCents` for threshold events. |
| **Durable Object** | Cloudflare strongly consistent per-key object; here `org:<orgId>:events` stores that company's subscriptions and delivery state. |
| **Queue / consumer / DLQ** | Cloudflare Queue delivers pointers; the consumer marks published and retries failures; a dead-letter queue stores repeated failures. |
| **Hyperdrive** | Cloudflare's pooled connection layer to Neon; the Worker reaches Neon through it. |
| **Events extension** | MCP extension `io.modelcontextprotocol/events` for server-initiated event delivery (poll, push, webhook). |
| **Fallback tool** | Plain tool `list_recent_events` for clients that do not declare the Events extension yet. |
| **Principal** | The identity (user/company) a subscription belongs to; checked against the verified company. |
| **Membership re-check** | Looking up the user's current company membership/role in the database before acting, not trusting an old role from the request. |
| **`idempotencyKey`** | Client-chosen key that makes a retried tool call return the original result instead of repeating the write. |
| **`integrityToken`** | Signed token from `prepare_order` proving which total the user reviewed before `create_order`. |

**Avoid saying:** "the model sends the company ID", "the event is sent inside `create_order` before the transaction commits", "KV stores the subscriptions", "eventId is `ord_…`" (old rows only; new events use `evt_…`).

---
