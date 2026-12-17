# Step 12 notes

Live server: https://learn-mcp-step-12.sheikhhamza.workers.dev/mcp
Route: On my own
Hours: 5
Time spent: Read the Step 12 README, studied book lessons 17.4, 17.3, 19.17, 19.6 and 14.8, and used the official Cloudflare Queues and Workers limits docs. Followed the Panaversity AI Method, including the Dr. Gilsdorf approach to improving the work in rounds, to plan and build the import. Tested valid and invalid CSVs myself and with AI in Claude and ChatGPT, ran the work-checker and local tests, and reviewed the work for a manual commit and push.

The Step 12 Worker is connected in ChatGPT as StockroomMCP-12. It runs the MCP endpoint, the order-import queue consumer, the dead-letter queue consumer, and a scheduled recovery job. This step uses its own Worker, queues, auth database, Neon branch and Hyperdrive routes so earlier steps remain separate.

## Done When

- [x] `bulk_import_orders` accepts an admin's CSV, saves the import and rows in Neon, sends queue messages, and returns an import ID.
- [x] `get_import_status` reports done, failed and pending counts plus failed row reasons for the signed-in user's import.
- [x] The Worker is configured with `learn-mcp-step-12-order-imports`, `learn-mcp-step-12-order-imports-dlq`, and a five-minute scheduled recovery trigger.
- [x] A mixed six-row CSV completed through the connected Step 12 server: 2 done, 4 failed, 0 pending. Invalid quantity, missing customer, missing product and invalid date each produced a row reason.
- [x] An earlier four-row CSV completed: 1 done, 3 failed, 0 pending. Repeating its request with the same idempotency key returned the same import ID.
- [x] Two realistic sample customers and four products were added for the later CSV checks. The all-valid four-row import finished with 4 done and 0 failed.
- [x] `claude.png` and `chatgpt.png` show completed imports and failed-row reasons in each client; the original screenshots are also in `evidence/`.
- [x] The learner ran `npm run typecheck` and reported that it passed.
- [x] After adjusting the one Durable Object isolation test timeout, the work-checker's full `--run` completed: `npm run typecheck` and `npm test` both passed. The test run covered 78 tests across 13 files.
- [x] Route and actual hours are recorded above.

## IN MY WORDS

I learned how to create a Cloudflare Queue, send order-import batches to it, and check what happened to each row. Testing the CSV imports helped me understand how the consumer works in the background and how the status tool shows completed and failed rows. This step felt easier than the earlier steps, and I did not run into a major difficulty. I am ready to move on to Step 13.

## Build and decisions

The producer accepts the exact CSV header `customer_id,product_id,quantity,unit_price,sold_at`, up to 64 KiB and 500 data rows. Each row represents one historical order line. It keeps the CSV under the selected company and current user, and a repeated idempotency key with the same CSV returns the original import. Queue messages carry the Step 7 tenant envelope and point to saved Neon chunks of up to 50 rows.

The consumer checks the saved import, current admin membership and tenant route before writing. Each row has an import ID and row number, so repeated delivery cannot create another order for that row. Row failures are stored with reasons. The dead-letter consumer and scheduled recovery job handle unfinished chunks; the schedule runs every five minutes. The import has a 24-hour deadline.

The Worker configuration binds the main queue as producer and consumer. The consumer receives at most two messages per invocation, waits up to five seconds for a batch, and allows three retries before the dead-letter queue. The queue and dead-letter queue names include `step-12` so a later step cannot consume this step's messages.

## Connected CSV checks

| Check | Import ID | Observed result |
| --- | --- | --- |
| Four rows with one valid order and three invalid rows | `860285ef-7818-424a-b00d-de0b9cfc10af` | 1 done, 3 failed, 0 pending; the valid order total was 19.98 USD. |
| Six rows with two valid orders and four invalid rows | `6400200a-0264-4ea3-9949-c2d643714829` | 2 done, 4 failed, 0 pending; failed rows were 3 through 6. |
| Four valid rows using the newer customers and products | `b54024ad-f8af-4cee-b345-00db2a762cbe` | 4 done, 0 failed, 0 pending; verified with the connected status tool. |

For the six-row import, row 3 had quantity `0`, row 4 used a missing customer, row 5 used a missing product, and row 6 had `not-a-date`. The connected `get_import_status` result confirmed `finished: true` and gave a separate failure reason for each row.

## Local setup

Run commands from `step-12-queues`:

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run deploy
```

Keep `.dev.vars` and `.env.*` files out of Git. A first `npm test` run passed 49 tests and timed out on the Durable Object cross-company isolation test after 30 seconds. A focused timing check showed the initial `updateDraft` call took about 21 seconds in the local Workers test runtime. That test now has a 60-second timeout; its isolation assertions are unchanged. An intermediate combined run was interrupted by the chat session after its first 54 tests passed, and the remaining groups passed separately. After fixing the work-checker's Windows `npm` launch, its full `--run` completed with both `npm run typecheck` and `npm test` passing. The live checker call from this machine received HTTP 403 rather than the expected unauthenticated 401; see [work-checker-issues.md](work-checker-issues.md).

## Progress

### 2026-12-17

- The Step 12 Worker was deployed and connected as StockroomMCP-12. The connected tool inventory showed 29 tools.
- A CSV with one valid and three invalid rows finished; status showed row-level reasons and one order at 19.98 USD. Reusing the same idempotency key returned the same import ID.
- Created two realistic sample customers and four products. A later six-row import finished with two valid and four failed rows. The failed reasons matched the four deliberately invalid values.
- An all-valid four-row CSV was supplied for Claude and ChatGPT. The connected status tool verified import `b54024ad-f8af-4cee-b345-00db2a762cbe` finished with 4 done, 0 failed and 0 pending.
- Added screenshots from Claude and ChatGPT as `claude.png` and `chatgpt.png` at the top of this step folder, with the originals in `evidence/`. The learner reported that `npm run typecheck` passed.
- The work-checker rule scan showed zero stack and tenancy-rule exceptions after the output-only `userId` schema was made strict.
- The first `npm test` run had 49 passes and one 30-second timeout in the cross-company Durable Object isolation test. The test passed when run alone but took about 21 seconds on its first Durable Object write, so only its timeout was increased to 60 seconds.
- The next combined test run passed the seven-file Workers group (50/50), database migration group (3/3), and order-import integration group (1/1). After the session interruption, the TCP probe (1/1) and sales/tenant integration group (23/23) passed separately. No test assertion failed after the timeout change.
- Updated the work-checker so Windows launches `npm.cmd` and a malformed HTTP response body no longer crashes the live check. Its self-test passed 38/38. A full Step 12 checker run then passed typecheck and all 78 tests; its unauthenticated live request received HTTP 403 from this machine and remains a finding to investigate.

## Reflection

- What I learned: I learned to create and test a queue, then check how an import progresses and reports row failures.
- What was hard and how I got past it: This step was easier than the earlier ones, and I did not face a major problem. I checked the import results to confirm the queue worked.
- What I will learn next on my own: I will continue with Step 13 and learn how Cloudflare Workflows handle durable jobs.
