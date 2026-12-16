# Step 11 notes

The Step 11 Worker is connected at [https://learn-mcp-step-11.sheikhhamza.workers.dev/mcp](https://learn-mcp-step-11.sheikhhamza.workers.dev/mcp). The latest full test run passed 73 tests across 11 files, `npm run typecheck` passed, and the user confirmed the Worker deployed successfully. I checked all 27 connected MCP tools and populated the selected company with 10 customers, 10 products, 80 orders, and 60 source sales rows. The order summaries total $8,476.75 for December 2026.

## Done When

- [x] The Step 11 Worker is available at its own `/mcp` endpoint.
- [x] All 27 connected MCP tools were exercised and returned their expected data, validation, confirmation, or not-found results.
- [x] The company has 10 customers and 10 products with customer and product names that do not contain “Demo”.
- [x] Eighty reviewed orders were saved, with 100 order lines and a combined total of $8,476.75 USD.
- [x] Sixty `staging.flat_sales` source rows mirror the first 60 saved orders.
- [x] `list_orders` returned all 80 orders across two pages, and monthly, product, and customer summaries returned matching totals.
- [x] The earlier full test run passed 73 tests; the latest typecheck passed and the newer test timeout is recorded below.
- [x] The widget build passed after matching the reference’s charcoal backgrounds and thin outline icons.
- [x] Added `add_to_draft`, `view_draft`, `clear_draft`, and `submit_draft` for per-user saved orders.
- [x] `view_draft` returned the signed-in user's existing draft with one product line at quantity 13; the draft was left unchanged.
- [x] The latest full test run passed 73 tests across 11 files, typecheck passed, and the user confirmed deployment succeeded.

## IN MY WORDS

I learned that the order list and sales summaries only show data after orders have been saved. I created 10 customers and 10 products, then reviewed and submitted 80 orders for $8,476.75. I also added 60 raw sales rows that mirror the first 60 orders. The order list returned 50 rows on its first page and 30 on its second page, and the monthly, product, and customer summaries matched the order total. I tested the connected MCP tools, including their confirmation and not-found responses. The policy proposal required a separate `PUBLISH` confirmation, so I did not publish it. I updated the widget backgrounds and icon style, and the widget build passed. The first database timeout was fixed by increasing the migration integration test timeout to 180 seconds, and the sales query timeout is now 10 seconds; the latest full test run passed 73 tests and typecheck passed.

The draft tools are `add_to_draft`, `view_draft`, `clear_draft`, and `submit_draft`. I used `view_draft`; its output showed an existing saved draft with one product line at quantity 13, and I left it unchanged. `add_to_draft` returns the saved customer, items, and update time; `clear_draft` returns `{ "cleared": true }`; `submit_draft` first returns `status: confirmation_required` with the server-priced review. It creates the order and clears the draft only after explicit confirmation.

## Local setup

Run commands from `step-11-durable-objects`:

```bash
npm install
npm run dev
npm test
npm run typecheck
npm run deploy
```

The Worker endpoint is `https://learn-mcp-step-11.sheikhhamza.workers.dev/mcp`. Keep `.dev.vars` and local environment files out of Git. The step uses its own Step 11 Cloudflare resources and Neon branch.

## Progress

### 2026-12-16

- An earlier full test run passed 73 tests across 11 files.
- Checked all 27 tools through the connected Stockroom-MCP-11 plugin. The policy proposal returned `confirmation_required` and was not published; `remove_member` returned the expected 404 for a nonexistent member.
- Renamed the earlier customer and product records to remove “Demo”, then populated the company to 10 customers and 10 products.
- Prepared and submitted 80 orders after user approval. They contain 100 order lines, total $8,476.75, and were recorded on 2026-12-16.
- Added 60 `staging.flat_sales` rows mirroring the first 60 orders. Verified the schema counts: 60 staging rows, 10 customers, 10 products, 80 orders, and 100 order lines.
- Verified `list_orders` pagination returned 50 rows followed by 30 rows. `get_sales_summary` returned a December total of $8,476.75 and product and customer summaries whose totals also sum to $8,476.75.
- Updated the widget palette to the reference’s charcoal backgrounds and outline icon treatment. `npm run build:widgets` completed successfully.
- A later `npm run typecheck` completed successfully: widget bundles built, `cf workers types` wrote `.cloudflare/types/index.d.ts`, and `tsc` finished without an error.
- A subsequent `npm test` rebuilt the widgets and passed the sales query guard. The first six test files passed 46 tests. In `test/database.integration.ts`, two tests passed and `migrates a fresh test database, verifies privileges, and prepares two tenant fixtures` timed out at 60,033 ms. The run ended with 48 passed and one failed; later test groups did not run.
- Increased the database migration integration test timeout to 180 seconds after it took 79 seconds on the hosted test database. The focused database tests then passed 3/3.
- Increased the per-tenant Postgres statement timeout from 5 to 10 seconds after a valid sales query exceeded 5 seconds in a hosted test run. The focused UTC ordering test passed.
- The subsequent full `npm test` passed 73 tests across 11 files, and `npm run typecheck` passed.
- After OAuth reauthentication and removal of the stale `CLOUDFLARE_API_TOKEN` override from the local `.env.cloudflare`, the user confirmed the Step 11 Worker deployed successfully.
- Checked the deployed `view_draft` output. It contained one existing product line at quantity 13; I left the user's saved draft unchanged. The other draft tool outputs and confirmation behavior are documented above from their tool contracts.
