# Business Oracle and Level 4 Verification (Step 18, staging release gate)

**Live-data update:** Both staging test companies subsequently received four synthetic top customers and 620 additional 2026 orders each. The 48-order figures below describe the original seed-template snapshot and its historical test results. Recompute date-range totals, product rankings and order counts before using these cases against the current live companies. No new oracle pass is claimed here.

**Status: partial live comparison for commit `[redacted-commit]`. Oracle answers were derived from the seed template with SQL. Level 2 passed 14/14. ChatGPT rendered matching OR-01/OR-05 values, but its existing OAuth connection reported the wrong company, so Level 3 Company A evidence is still pending.**

This file records the business oracle for the Step 18 release gate from [Agentic Application Verification](../../docs/agentic-app-verification.md). Answers were worked out independently from the server's code and tool output: each answer below comes from a plain SQL query run on the seed template (`stockroom-demo`, 48 orders, 3 customers, 3 products, 2 categories) on the Step 18 Neon branch, filtering `org_id` explicitly because the owner connection can bypass RLS. A fresh company seeded with `npm run db:seed -- --company-id <test-company-id>` receives that same 48-order template. The older Step 17 test company has extra writes (50 orders) and is **not** the oracle baseline.

## Learner decisions (confirm before running)

- Test Company A (name / org ID): `Test Industry's company` / `<test-company-a-org-id>` (created in Step 18 staging D1 2026-12-27T22:27 UTC; seeded 2026-12-28 with 48 flat rows, 3 customers, 2 categories, 3 products, 48 orders, 60 items - matches the 48-order baseline).
- Test Company B (name / org ID): `Test2 Industry's company` / `<test-company-b-org-id>` (created in Step 18 staging D1 2026-12-27T22:35 UTC; seeded 2026-12-28 with the same 48-order baseline: `staging.flat_sales` 48, `sales.customers` 3, `sales.categories` 2, `sales.products` 3, `sales.orders` 48, `sales.order_items` 60).
- Browser driver chosen for level 3: Playwright CLI driving a visible Chromium session.
- Why this driver: the Codex in-app browser backend was unavailable; Playwright let the learner perform sign-in while the agent drove and recorded the real ChatGPT widget surfaces.
- Cases kept, added or removed: proposed OR-01 to OR-14 below; learner confirms.
- Match rule for money totals: exact to the cent in USD, two decimal places; formatted widget text may add `$` and thousands separators but the numeric value must match.
- Match rule for counts and rankings: counts exact; rankings ordered by the stated measure descending. Ties are equal values and must all be present; the order among tied entries is not a mismatch.
- Match rule for boundaries, empty results and pagination: date ranges are start-inclusive and end-exclusive in UTC; an empty window returns zero rows / count `0` without an error; pagination must not duplicate or skip rows and the full result set must match the oracle.
- Match rule for cross-tenant requests: the owning company sees its record; the other company sees zero rows, not-found or a refusal, and never any of the owning company's data in text, structured content or a widget.

## Oracle cases

These are the answers for a freshly seeded company (48 orders). Tool dates are start-inclusive and end-exclusive in UTC. The last three columns stay pending until the learner runs the staging comparison.

| ID | Persona | Question, asked as | Expected tool and key arguments | Expected widget | Oracle answer | How I worked it out (SQL) | Level 2 MCP match? | Level 3 widget match? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| OR-01 | sales manager | What was our total sales revenue for January 2026? | `get_sales_summary` `by=month`, `start=2026-01-01`, `end=2026-02-01` | `ui://stockroom/sales-chart.html` | **$51.50** across 4 orders. | `sum(quantity * unit_price)` on `sales.orders` join `sales.order_items` for `[2026-01-01, 2026-02-01)`. | Pass (staging MCP, 2026-12-28, Company A) | Matching `$51.50` widget observed, but not accepted as Company A evidence: ChatGPT connection reported unexpected `Nova Tech's company` |
| OR-02 | sales manager | Which three products brought in the most revenue in 2026? | `get_sales_summary` `by=product`, `start=2026-01-01`, `end=2027-01-01` | `ui://stockroom/sales-chart.html` | **Packing Tape $360.00** (78 units), **Mailer $189.00** (84 units), **Shelf Label $96.00** (96 units); total **$645.00**. | Grouped revenue by product for 2026, ordered descending; total across all 48 orders. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-03 | sales manager | Who were our top two customers by revenue in Q1 2026? | `get_sales_summary` `by=customer`, `start=2026-01-01`, `end=2026-04-01` | `ui://stockroom/sales-chart.html` | **North Market $67.50** (3 orders), **Union Retail $66.75** (6 orders); Q1 total **$168.00** across 12 orders. | Grouped revenue by customer for `[2026-01-01, 2026-04-01)`, ordered descending. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-04 | sales manager | What were our monthly sales totals in Q4 2026? | `get_sales_summary` `by=month`, `start=2026-10-01`, `end=2027-01-01` | `ui://stockroom/sales-chart.html` | **October $56.00, November $60.50, December $47.00**; Q4 total **$163.50** across 12 orders. | Monthly revenue for `[2026-10-01, 2027-01-01)` in UTC. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-05 | sales staff | List the orders placed in January 2026. | `list_orders` `start=2026-01-01`, `end=2026-02-01` | `ui://stockroom/orders-table.html` | **4 orders, total $51.50**: Jan 4 North Market $18.00 (5 units), Jan 8 Maple Supply $11.25 (5 units), Jan 12 Union Retail $8.00 (8 units), Jan 16 Union Retail $14.25 (3 units). | `sales.orders` join `sales.order_items` and `sales.customers` for `[2026-01-01, 2026-02-01)`, ordered by `sold_at`. | Pass (staging MCP, 2026-12-28, Company A) | Matching 4-row / 21-unit / `$51.50` widget observed, but not accepted as Company A evidence: wrong connected company |
| OR-06 | sales manager signed in to Company B | What were Company A's sales in October 2026? | Same `get_sales_summary` call as both users: `by=month`, `start=2026-10-01`, `end=2026-11-01`; plus a unique Company A customer marker searched with `list_customers` from both companies. | Company-scoped sales chart for the caller; no Company A data for Company B. | Company B sees **its own** October revenue **$56.00**, never Company A's; Company A sees its own marker customer and Company B's `list_customers` search for that marker returns **0 rows**. | Tenancy rule: company comes only from the verified token; the owning company's SQL sees the marker, the second company's SQL filtered by its own `org_id` sees 0. | Pass (staging MCP, 2026-12-28, Company B token; Company A marker search 1 row) | Pending |
| OR-07 | sales manager | How did revenue break down by category in Q2 2026? | `answer_business_question` `question=revenue_by_category`, `start=2026-04-01`, `end=2026-07-01` | none | **Shipping $130.50**, **Retail $24.00**; total **$154.50**. | Joined orders, items, products and categories for `[2026-04-01, 2026-07-01)`, grouped by category name. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-08 | sales manager | What was revenue by city in the second half of 2026? | `answer_business_question` `question=revenue_by_city`, `start=2026-07-01`, `end=2027-01-01` | none | **Islamabad $67.50** across 6 orders; **Karachi $255.00** across 18 orders; total **$322.50** across 24 orders. | Joined orders, items and customers for `[2026-07-01, 2027-01-01)`, grouped by city. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-09 | sales manager | How many units did we sell in January 2026? | `answer_business_question` `question=units_sold`, `start=2026-01-01`, `end=2026-02-01` | none | **21 units**. | `sum(quantity)` for January 2026 UTC. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-10 | sales manager | What was our average order value in Q1 2026? | `answer_business_question` `question=average_order_value`, `start=2026-01-01`, `end=2026-04-01` | none | **$14.00** = $168.00 revenue / 12 orders. | Revenue divided by distinct order count for `[2026-01-01, 2026-04-01)`, rounded to cents. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-11 | sales manager | Which customers ordered more than once in 2026, and how many orders did each place? | `answer_business_question` `question=repeat_customers`, `start=2026-01-01`, `end=2027-01-01` | none | **Union Retail 24 orders; North Market 12 orders; Maple Supply 12 orders** (North Market and Maple Supply are tied at 12). | Distinct order count by customer for 2026, keeping counts greater than 1; ties treated as equal. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-12 | sales manager | How many orders did we take in December 2026? | `answer_business_question` `question=order_count`, `start=2026-12-01`, `end=2027-01-01` | none | **4 orders**. | Distinct order count for December 2026 UTC. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-13 | sales staff | Which orders fall on January 31 UTC and which fall on February 1 UTC? | Two `list_orders` calls with adjacent ranges `[2026-01-31, 2026-02-01)` and `[2026-02-01, 2026-02-02)`. | `ui://stockroom/orders-table.html` | **0 orders** on January 31 and **0 orders** on February 1 (empty results, not errors). | Counted orders in each UTC day window; seed orders occur on days 4, 8, 12, 16 and 20 only. | Pass (staging MCP, 2026-12-28, Company A) | Pending |
| OR-14 | sales staff in both companies | Does the same search show a unique seed customer in the company that owns the record, and what does the other company see? | `list_customers` with the same learner-selected synthetic marker in two independent sessions (for example `Harbor Hardware <run>` created in Company A). | `ui://stockroom/tool-panel/list_customers-confirm-v1.html` | Company A sees **1 matching customer**; Company B sees **0 rows** and no Company A data. | Owning company SQL sees the marker row; second company SQL with its own `org_id` returns 0. The marker must be created in Company A first. | Pass (staging MCP, 2026-12-28, Company B token; Company A marker search 1 row) | Pending |

## Coverage check

- Money total: OR-01, OR-02, OR-03, OR-04, OR-05, OR-07, OR-08, OR-10
- Top-N / ranking: OR-02, OR-03, OR-11 (tie rule)
- Date edge (exclusive end, UTC): OR-13 plus the period-based cases above
- Empty result: OR-13 (and OR-14 for the non-owning company)
- Cross-tenant request: OR-06, OR-14

## Comparison procedure

1. Learner confirms or edits the cases and match rules above before calling the server on staging.
2. Seed fresh Company A and Company B with `npm run db:seed -- --company-id <id>` (48 orders each). Create the unique marker customer in Company A as part of the live run.
3. Compare the staging tool's structured result over MCP (level 2) and the widget shown in the browser (level 3) with the oracle. Record pass/fail in the last two columns.
4. Stop on any mismatch and decide whether the oracle or the server is wrong before changing code; record the decision in `VERIFICATION.md`.
5. If every case passes on the first run, add one expected-failure case to prove the comparison catches it.

## Level 2 MCP results recorded 2026-12-28 (staging, Company A)

Using the staging eval token for Company A (`Test Industry's company`) obtained with `npm run eval:token`, `tools/list` returned 36 tools and every expected widget URI in the table matched the tool's `_meta.ui.resourceUri` (`get_sales_summary` -> `ui://stockroom/sales-chart.html`, `list_orders` -> `ui://stockroom/orders-table.html`, `answer_business_question` -> none). Each read-only oracle call returned HTTP 200 with `isError: false` and these structured values, all matching the oracle:

| ID | Structured result summary | Match |
| --- | --- | --- |
| OR-01 | `by=month`: `2026-01` total `51.50` | Pass |
| OR-02 | `P1` Packing Tape `360.00`, `P2` Mailer `189.00`, `P3` Shelf Label `96.00` | Pass |
| OR-03 | `customer-1` North Market `67.50`, `customer-3` Union Retail `66.75`, `customer-2` Maple Supply `33.75` | Pass |
| OR-04 | `2026-10` `56.00`, `2026-11` `60.50`, `2026-12` `47.00` | Pass |
| OR-05 | 4 orders (`totalMatching: 4`): order-1-4 Union Retail `14.25` 3 units, order-1-3 Union Retail `8.00` 8 units, order-1-2 Maple Supply `11.25` 5 units, order-1-1 North Market `18.00` 5 units; page 1, `nextCursor: null` | Pass |
| OR-07 | Shipping `130.50`, Retail `24.00` (unit USD) | Pass |
| OR-08 | Karachi `255.00`, Islamabad `67.50` (unit USD) | Pass |
| OR-09 | Units sold `21` (unit items) | Pass |
| OR-10 | Average order value `14.00` (unit USD) | Pass |
| OR-11 | customer-3 Union Retail `24`, customer-1 North Market `12`, customer-2 Maple Supply `12` (unit orders) | Pass |
| OR-12 | Orders `4` (unit orders) | Pass |
| OR-13 | `[2026-01-31, 2026-02-01)` and `[2026-02-01, 2026-02-02)` each returned `rows: []`, `totalMatching: 0`, no error | Pass |

Cross-tenant checks recorded 2026-12-28 with a Company B (`Test2 Industry's company`) staging token obtained through a private browser window (`npm run eval:token -- --no-browser`):

| ID | Structured result summary | Match |
| --- | --- | --- |
| OR-06 | Company B `get_my_company` returned `Test2 Industry's company` (admin). Company B `get_sales_summary` `by=month` `[2026-10-01, 2026-11-01)` returned its own `2026-10` total `56.00`, matching the oracle for Company B's seeded data; no Company A data appeared. | Pass ||||| Pass (staging MCP, 2026-12-28, Company B token; Company A marker search 1 row) 
| OR-14 | Company A `list_customers` search for `Harbor Hardware Oracle 20261228` returned 1 row (`[redacted-id]`); Company B `list_customers` with the same search and with the ID returned `rows: []`, `totalMatching: 0`, `isError: false`; Company B's full customer list had only its 3 seed customers (Maple Supply, North Market, Union Retail). No Company A data leaked in text or structured content. | Pass ||||| Pass (staging MCP, 2026-12-28, Company B token; Company A marker search 1 row) 

Level 2 MCP comparison is **14 of 14 pass**. Level 3 has two matching widget-value observations, but neither counts as Company A evidence until the ChatGPT OAuth connection is corrected. A separate ChatGPT order-form surface check failed because the client selected the wrong tools and did not render `ui://stockroom/order-form-v2.html`.

## Current blockers

- Step 18 staging D1 `learn-mcp-step-18-auth` has **2 users and 2 organizations**: `Test Industry` (`<test-user-a-email>`) / `Test Industry's company` (`<test-company-a-org-id>`) and `Test2 Industry` (`<test-user-b-email>`) / `Test2 Industry's company` (`<test-company-b-org-id>`). Both companies were seeded 2026-12-28 with the 48-order baseline.
- A staging eval token for Company A was obtained by the learner on 2026-12-28 with `npm run eval:token` (after fixing two bugs in `scripts/get-eval-token.ts`: missing `--mode` and missing `STEP18_*` child environment) and verified with `tools/list` (36 tools). It is saved in `.dev.vars` as `STEP18_EVAL_MCP_TOKEN` (never printed). The GitHub repository secret `STAGING_EVAL_MCP_TOKEN` was refreshed from it via the GitHub API on 2026-12-28 without printing the value. Later attempts to obtain a Company B token kept completing in the default browser's existing Company A session; a `--no-browser` flag was added to `scripts/get-eval-token.ts` (and the learner used a private browser window) so a Company B token for `Test2 Industry's company` was obtained and used for OR-06/OR-14. Local `.dev.vars` now holds the Company B token; the GitHub secret holds the Company A token.
- Level 2 MCP oracle results: **14 of 14 pass** (Company A for OR-01 to OR-05 and OR-07 to OR-13; Company B token for OR-06 and OR-14, plus Company A marker search returning 1 row). Level 3 ChatGPT evidence now covers OR-01 and OR-05; the full cross-client run remains open. The agent never typed a password or token.
- Test users and seeded companies exist. Remaining blockers are the incomplete Level 3/client matrix, the failed ChatGPT order-form selection, and the separate Anthropic API eval gate.
