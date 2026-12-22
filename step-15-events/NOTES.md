# Step 15 notes: Events

Live server: https://learn-mcp-step-15.sheikhhamza.workers.dev/mcp
Route: On my own
Hours: 3
Defence video: <add the unlisted link after recording
Time spent: Read the Step 15 README, Lessons and the MCP Events docs, checked the client support matrix, made a plan, copied Step 14 into `step-15-events` with its own resources, built the two events with a transactional outbox and queue delivery, added the `list_recent_events` fallback and tests, deployed, tested with Claude and ChatGPT, and fixed the issues that came up.

The Step 15 Worker is connected in Claude and ChatGPT as `learn-mcp-step-15`. It runs the `/mcp` endpoint, the order-import queues and scheduled recovery inherited from Step 13, the sales-report Workflow and task tools from Step 14, and the new Events support. This step uses its own Worker name, D1 auth database, KV namespace, Hyperdrive config, Neon branch, queues, Workflow and Durable Object names so earlier steps remain separate and keep working while they are graded.

## Plan

1. Read the Events extension overview and the client support matrix, then decide how subscriptions and delivery work for a company with many members.
2. Copy Step 14 into `step-15-events` and rename every step-specific resource and Worker name to Step 15.
3. Define `order.created` and `sales.threshold_reached` with small, actionable payloads and stable event IDs.
4. Add a transactional outbox table in Neon (`025_events.sql`, plus `026_event_outbox_sequence_grant.sql` for the connector role's sequence access) and write events in the same transaction as the order or threshold change.
5. Deliver from the outbox through dedicated queues and a per-company Durable Object (`org:<orgId>:events`) that stores webhook subscriptions, cursors and last-delivered IDs.
6. Keep `list_recent_events` as a plain read-only fallback tool for Claude and ChatGPT, and make its text output show each `eventId`, `name`, timestamp and `orderId`.
7. Add tests for payloads, tenant isolation, duplicate delivery, dedupe keys and the fallback text, then deploy and verify live in both clients.

## Done When

- [x] Copied the Step 14 code into `step-15-events` as an independent `learn-mcp-step-15` Worker with its own D1 auth database, KV namespace, Hyperdrive config, Neon branch, queues, Workflow and Durable Object names.
- [x] Migration `025_events.sql` creates the outbox table with row-level security and grants the connector role access; `026_event_outbox_sequence_grant.sql` grants the connector role `USAGE` on the outbox ID sequence.
- [x] `order.created` is written in the same transaction as `create_order`; it carries only `orderId`, `customerId`, `customerName`, `total`, `currency` and `createdAt`.
- [x] `sales.threshold_reached` is written once per UTC month and threshold (`YYYY-MM:thresholdCents` dedupe key); it carries `month`, `total`, `threshold`, `currency` and `reachedAt`.
- [x] Event IDs are stable and start with `evt_`: `evt_<orderId>` for an order and `evt_<uuid>` for a threshold event.
- [x] A company-wide event is delivered only to that company's subscribers through `org:<orgId>:events`; a subscription whose principal belongs to another company is refused.
- [x] A duplicate event ID delivered to the same subscription is ignored using the stored last-delivered ID.
- [x] Webhook URLs are HTTPS only, private/local addresses are blocked, redirects are not followed, and membership is re-checked before delivery.
- [x] `list_recent_events` returns the published outbox for the caller's company and shows event IDs, names and order IDs in its text content, not only in `structuredContent`.
- [x] Event currency comes from the company settings instead of a hard-coded `"USD"`.
- [x] `npm run typecheck`, `node scripts/check-sales-query-guard.ts` and `npm run test:auth` pass (8 files, 69 tests, including 17 tests in `test/events.test.ts`).
- [x] Live isolation verified both ways: Nova Tech's new order created event `evt_f9415737-7231-419c-a992-fe6b0414163b` (`order.created`), Event Retail did not see it in `list_recent_events`, and Nova Tech did not see Event Retail's events.
- [x] Client support status recorded under [Client support status](#client-support-status): Claude does not declare Events yet and ChatGPT supports webhook delivery only, so both were tested with the `list_recent_events` fallback.
- [x] `claude.png` and `chatgpt.png` added to this step's folder showing the fallback events output in each client.
- [x] Tagged `step-15-done`, pushed, and the submission form updated.

## IN MY WORDS

This step showed me how an MCP server can tell a client that something happened instead of waiting for the model to ask again. I learned the transactional outbox pattern: the order and its event rows are saved in the same database transaction, so a rolled-back order never produces an event, and a queue then marks the event published without making `create_order` wait for slow subscribers. I also learned why event design matters: payloads carry IDs and totals, not full customer records, and stable event IDs make duplicate delivery harmless. Testing the deployed server caught two real bugs, a missing sequence privilege for the connector role and a fallback tool that hid event IDs from the text response, and I fixed both.

## Build and decisions

The server implements two business events. `order.created` is inserted into `sales.event_outbox` in the same Neon transaction as `create_order`; `sales.threshold_reached` is inserted in that same transaction when the month's order total crosses the company's `salesThreshold`, using the dedupe key `YYYY-MM:thresholdCents` so the same month and threshold is announced only once. The outbox row holds the event ID, event name, JSON payload and `occurred_at`; `published_at` is set after delivery is queued. Event IDs are derived deterministically for orders (`evt_<orderId>`) and random UUIDs for threshold events (`evt_<uuid>`), and both start with `evt_`.

After commit, the Worker sends a pointer message (tenant envelope plus outbox row ID, never the payload) to the `event-publish` queue. The consumer re-checks membership and marks the outbox row published; if the post-commit send fails, the inline fallback and the scheduled recovery job mark committed rows published so no event is lost. A separate webhook retry queue handles redelivery and dead-letters repeated failures. Delivery is tenant-scoped: subscriptions live in one Durable Object per company (`org:<orgId>:events`), the store adapter refuses any principal outside the verified org prefix, and webhook sends re-check the subscriber's membership before delivery.

The SDK's `EventsExtension` from `@modelcontextprotocol/server` 2.6.0 (pinned because the API is experimental) handles `events/list`, `poll`, `stream`, `subscribe` and `unsubscribe`, plus webhook verification and HMAC signing. Plain tool `list_recent_events` remains for clients that do not declare Events, scoped to the caller's company and returned with `cacheScope: "private"`. Its text output lists each event's `eventId`, name, timestamp and payload fields so models and users see the IDs in the chat response, with the same data also in `structuredContent`.

## Durable Object decision

I chose **Option 2: One Durable Object per Company** because Stockroom needs to manage company-level events such as `sales.threshold_reached` and `order.created`. Each company has its own Durable Object that stores subscriptions for all its members. When an event occurs, the company DO checks which members have subscribed and delivers the event only to them. This makes subscription management and company-wide event distribution simpler and reduces the need to look up multiple individual Durable Objects. I did not choose Option 1 (Pre-User DO + Index) because it requires an additional index to find subscribed users and then contact their individual Durable Objects, making company-wide event delivery more complex. Option 2 also helps maintain tenant isolation because each company's subscriptions are managed separately.

## Deployed fixes

- **Missing outbox sequence grant.** After `025_events.sql` was applied, `create_order` failed with "The order could not be saved (unavailable:error)" while `prepare_order` worked. Migration `006_tenant_rls_and_connector.sql` revoked all sequence privileges from `stockroom_connector`, and the new `bigserial` outbox ID needed `USAGE` on `sales.event_outbox_id_seq`. Added `026_event_outbox_sequence_grant.sql` (`GRANT USAGE, SELECT ON SEQUENCE sales.event_outbox_id_seq TO stockroom_connector`), applied it with `npm run db:migrate`, and verified with `has_sequence_privilege` that the connector role can use the sequence and insert into the outbox.
- **Error messages kept clean.** The tool now returns a recoverable message telling the model to retry with the same idempotency key, while the real PostgreSQL error detail is logged through redacted `safeErrorDetail` output instead of leaking into the client message.
- **Fallback text hid event IDs.** `list_recent_events` originally returned only "Found 1 recent event." in text content, with IDs visible only in `structuredContent`. Added `recentEventsText` so the text lists `eventId`, `name`, timestamp, `orderId` and other payload fields, with a test for it.
- **Event ID prefix and currency.** Changed IDs from `ord_`/`thr_` to `evt_` everywhere and took `currency` from `sales.company_settings` instead of hard-coding `"USD"`. Older rows created before this change keep their old `ord_` ID.
- **Post-auth connection error.** Rotating `ORDER_INTEGRITY_KEYRING` had left a stale keyring secret behind a `mcp_server_setup_failed` / `keyring_invalid_json` error; updating the deployed secret fixed sign-in.

## Prompts from the README

**1. Copy Step 14 into `step-15-events/`.**

```text
Copy my step-14 code into step-15-events/ and set it up as a new step by following "Copying a step" in AGENTS.md, so it deploys as learn-mcp-step-15 with its own resources and my earlier steps keep working while they are graded. Before you create anything, list what you will copy, rename and create, and tell me anything I have to do by hand.
```

**2. Check client support, then plan.**

```text
Read the MCP Events extension docs linked in this step and explain how clients subscribe and how servers emit events (poll, push and webhook). Then plan event support for this server: the event names and payloads, where subscriptions live, how events are delivered through a queue, how duplicates are avoided, and a list_recent_events fallback tool for clients that don't support Events.
```

**3. Define events.**

```text
Define two events, order.created and sales.threshold_reached, with small, actionable payloads. Document each in the code.
```

**4. Emit them.**

```text
Emit order.created whenever create_order succeeds, and sales.threshold_reached when monthly sales cross a configurable threshold. Write each event to an outbox table in the same transaction as the change that caused it (the transactional outbox pattern), then publish from the outbox through a queue like the one from step 12, so a slow client never blocks a tool call, a failed send after the commit never loses an event, and a rolled-back order never sends one. Decide where subscriptions and threshold state live, and explain the trade-off in NOTES.md: per user in their UserState Durable Object from step 11 (simple, but a company-wide event such as sales.threshold_reached must then find every subscribed user), or one Durable Object per company named from the company ID (one place to fan out, but it holds every member's subscriptions). Carry the step 7 tenant envelope on every event, and deliver it only to subscribers in the same company. If you deliver by webhook, check each URL yourself (https only, a host that isn't a private or local address, and no redirects followed) rather than relying on the platform to block internal addresses.
```

**5. Connect to tasks and widgets.**

```text
Show how an event can lead the model to start a report task or show a widget, and add an example flow.
```

**6. Test it.**

```text
Add list_recent_events as the fallback, and tests that one company never receives another company's events and that a duplicate delivery is ignored. Then deploy and give me a way to trigger each event and confirm it arrived.
```

## Tests

`npm run test:auth` runs 8 test files with 69 tests passing. `test/events.test.ts` has 17 tests covering:

- `order.created` and `sales.threshold_reached` payloads stay minimal (IDs, names, totals, currency, timestamps only).
- Event Durable Objects are named per company (`org:<orgId>:events`) and keep separate companies' subscriptions separate.
- A subscription whose principal belongs to another company is refused.
- Last-delivered event IDs are tracked per subscription, and a duplicate event ID delivered to the same subscription is ignored.
- Month boundaries are inclusive at the start and exclusive at the end, and the threshold dedupe key is stable from month and threshold.
- Outbox rows convert to stable event occurrences, fallback tool input is bounded, and outbox inserts/reads use the tenant predicate.
- Publish queue messages contain only pointers and the tenant envelope.
- Every event ID starts with `evt_`.
- Fallback text shows event IDs and order IDs, not just `structuredContent`.

`npm run typecheck` and `node scripts/check-sales-query-guard.ts` also pass.

## Isolation and live checks

- **Nova Tech's company (Claude):** created order `f9415737-7231-419c-a992-fe6b0414163b` and received event `evt_f9415737-7231-419c-a992-fe6b0414163b` (`order.created`, `orderId` matching the order) from `list_recent_events` after the wait. Database confirmed the row belongs to Nova Tech's company and is published.
- **Event Retail's company (ChatGPT):** `list_recent_events` returned its own 4 events (3 `order.created` plus 1 `sales.threshold_reached`) and did not include Nova Tech's `evt_f9415737-7231-419c-a992-fe6b0414163b`.
- **Reverse direction:** Nova Tech's `list_recent_events` returned no Event Retail events, including not returning `evt_b0215b9e-9819-47eb-8aab-9a12c6289636`.
- **Threshold check:** lowered the company threshold and created an order; one `sales.threshold_reached` event appeared, and later orders in the same month did not repeat it for the same month and threshold.
- **Old prefix:** Event Retail's list also showed `ord_d9999e26-6133-401d-bb52-236d6737ffc7`, an event created before the `evt_` rename; new events use `evt_`.

## Client support status

- **Claude (claude.ai / Claude Desktop):** does not declare the MCP Events extension yet (Events is not supported in Claude in the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix)). The server still works, and `list_recent_events` returned the new `order.created` event for Nova Tech with its `eventId`, name and `orderId`.
- **ChatGPT (custom MCP server):** the matrix lists webhook delivery support only, so push/poll testing used the `list_recent_events` fallback there. It returned Event Retail's own 4 events and correctly excluded Nova Tech's event.
- **Events extension delivery:** the extension is wired through the SDK `EventsExtension`, so an Events-capable client can call `events/list`, `poll`, `stream` and `subscribe`; webhook subscriptions store the last-delivered event ID for deduplication.

## Local setup

Run commands from `step-15-events`:

```bash
npm install
npm run dev
npm run typecheck
npm run test:auth
node scripts/check-sales-query-guard.ts
npm run db:migrate
npm run deploy
```

Keep `.dev.vars` and `.env.*` files out of Git. Apply Neon migrations with `npm run db:migrate`; both `025_events.sql` and `026_event_outbox_sequence_grant.sql` must be applied before testing events against the deployed Worker.

## Progress

### 2026-12-21

- Copied Step 14 into `step-15-events`, renamed the Worker and resources to `learn-mcp-step-15`, and created its own D1 auth database, KV namespace, Hyperdrive config, Neon branch, order-import and event queues, and Durable Object bindings.
- Added `025_events.sql`, `src/events.ts`, `src/events-extension.ts`, `src/events-queue.ts` and `src/company-events.ts`, wired them into `src/index.ts` and `src/sales.ts`, and deployed the first Step 15 version.
- Fixed the `ORDER_INTEGRITY_KEYRING` secret so MCP sign-in connected successfully.

### 2026-12-22

- Fixed `create_order` failing with a database error: the connector role lacked `USAGE` on `sales.event_outbox_id_seq`, so added and applied `026_event_outbox_sequence_grant.sql`.
- Made `list_recent_events` include `eventId`, name, timestamp and payload fields in its text output, with a test.
- Changed every new event ID to start with `evt_` and took event currency from company settings, with tests; deployed version `4eed6379-ca5e-4af3-b8e4-7e88609f8432`.
- Ran `npm run test:auth`: 8 files, 69 tests passed, including 17 in `test/events.test.ts`.
- Verified live in Claude (Nova Tech) and ChatGPT (Event Retail): order creation produced `evt_` events, the fallback showed IDs in text, and neither company saw the other's events.

## Reflection

- What I learned: I learned how the MCP Events extension lets a server announce business changes, how the transactional outbox keeps event rows consistent with the order write, how a per-company Durable Object stores subscriptions and dedupe state, and how a plain fallback tool keeps events usable in Claude and ChatGPT today.
- What was hard and how I got past it: Deployed testing failed on `create_order` with an unclear database error; checking the migration history and PostgreSQL sequence privileges showed the connector role had no `USAGE` on the new outbox sequence, which I fixed with a migration and verified. The fallback tool also hid event IDs from the text response, which I fixed and covered with a test.
- What I will learn next on my own: I will continue with Step 16 and learn security hardening for MCP servers: threat modeling, least-privilege tokens, confirmation patterns and secret handling.
