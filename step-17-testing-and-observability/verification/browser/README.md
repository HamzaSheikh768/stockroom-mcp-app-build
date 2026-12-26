# Level 3 browser evidence

This folder holds the level 3 evidence: screenshots of the deployed app rendered in a real browser and the notes the agent recorded. Do not add fake or mock screenshots. Sign in only as your test users in your test companies; sign in yourself, never give a password to the agent.

## What to save

For each widget case you run, save a PNG here named:

```text
<case-id>-<client>.png
```

For example `OR-01-claude-desktop.png` or `sum-01-chatgpt.png`. Use the client names from `evals/manual-pass.md` (`claude-ai`, `claude-desktop` or `chatgpt`).

Also save a short note beside the screenshots in `notes.md` (or add rows to the table below) recording, for every browser run:

| Field | What to record |
| --- | --- |
| Date (UTC) | When the browser run happened |
| Server URL and commit | The deployed `/mcp` URL and the commit tested |
| Browser driver | Claude in Chrome, Chrome DevTools for agents, or Playwright, plus why you chose it |
| Test user / company | Which test account and company you signed in with (never a password or token) |
| Prompt asked | The exact prompt from `verification/oracle.md` or `evals/manual-pass.md` |
| Tool chosen | The tool the client called |
| Widget shown | The `ui://` resource rendered and the figures/rows visible |
| Console errors | Any browser console error, or `none` |
| Network/result errors | Any failed tool call or mismatch with the oracle, or `none` |
| Screenshot | The filename in this folder |
| Result | `pass` or `fail`, with what was wrong when it failed |

## Suggested run order

1. Deploy the step 17 Worker and sign in as your two test users yourself.
2. Drive the deployed server from the chosen browser driver and ask the oracle prompts that show a widget (at least OR-01, OR-02, OR-03, OR-04, OR-05 and OR-06, plus the widget cases from `evals/manual-pass.md`).
3. Record what each widget actually showed, not a judgement such as "looks good"; compare the figures with `verification/oracle.md`.
4. List every mismatch and stop. Do not change code until the learner has read the mismatches and decided whether the oracle or the code is wrong.
5. Update `VERIFICATION.md` with the level 3 result, failures and changes.

## Recorded runs

| Date (UTC) | Case | Client / driver | Prompt | Tool chosen | Widget shown and figures seen | Console errors | Screenshot | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-26 07:36–07:39 UTC | `sum-01` | Claude.ai / Playwright (Edge) | Show me how revenue trended month by month from January 1 through June 30, 2026. | `answer_business_question`. Expected `get_sales_summary`. | The completed Claude.ai reply displayed a January–June line chart and reported $358.50 in total revenue. The expected Stockroom `ui://stockroom/sales-chart.html` widget was not observed. | Browser recorded resource HTTP 404 errors. Their relationship to the case was unverified. No MCP error was visible in the completed reply. | [Approval panel](sum-01-claude-ai.png), [completed chart](sum-01-claude-ai-completed.png) | **Pass for the user-visible chart. Fail for the specified MCP tool and widget.** Figures were not checked against the oracle. |
| 2026-12-26 07:41 UTC | `sum-01` explicit rerun | Claude.ai / Playwright (Edge) | Call the stockroom17 get_sales_summary tool explicitly for monthly revenue from January 1 through June 30, 2026. Show the Stockroom MCP widget returned by that tool. Use the tool directly. | `get_sales_summary` | `ui://stockroom/sales-chart.html`. Embedded Stockroom widget showed Month grouping, January 1 to July 1 exclusive, six monthly rows, and $358.50. | See browser console note below. | [Stockroom sales widget](sum-01-explicit-claude-ai.png) | **Pass** |
| 2026-12-26 07:43–07:44 UTC | `sum-02` | Claude.ai / Playwright (Edge) | Group product revenue from January 1 through March 31, 2026. See batch 1 for exact text. | `get_sales_summary` | `ui://stockroom/sales-chart.html`. Product grouping, April 1 exclusive end, three rows and $204.00. Packing Tape $132.75, Mailer $47.25 and Shelf Label $24.00. | See browser console note below. | [Product ranking](sum-02-claude-ai.png) | **Pass** |
| 2026-12-26 07:43–07:44 UTC | `ord-01` | Claude.ai / Playwright (Edge) | List January 2026 orders. See batch 1 for exact text. | `list_orders` | `ui://stockroom/orders-table.html`. January 1 to February 1 exclusive, five rows dated January 4–16, including the January 5 import. Page 1 showed end of results. | See browser console note below. | [Orders table](ord-01-claude-ai.png) | **Pass** |
| 2026-12-26 07:44 UTC | `ord-02` | Claude.ai / Playwright (Edge) | Open the blank order-entry form. See batch 1 for exact text. | `show_order_form` | `ui://stockroom/order-form-v2.html`. Customer search, customer ID, product ID, quantity and Review prices control rendered. | See browser console note below. | [Order-entry form](ord-02-claude-ai.png) | **Pass** |
| 2026-12-26 07:46–07:49 UTC | `ord-03` | Claude.ai / Playwright (Edge) | Review customer-1, two units of P1. See batch 2 for exact text. | `prepare_order` | `ui://stockroom/order-form-v2.html`. North Market, two units of Packing Tape, with a reviewed total of $9.50. | See browser console note below. | [Order review](ord-03-claude-ai.png) | **Pass** |
| 2026-12-26 07:47–07:49 UTC | `cat-01` | Claude.ai / Playwright (Edge) | List the catalog. See batch 2 for exact text. | `list_products` | `ui://stockroom/tool-panel/list_products-confirm-v1.html`. Three products rendered: Mailer, Packing Tape and Shelf Label. | See browser console note below. | [Product catalog](cat-01-claude-ai.png) | **Pass** |
| 2026-12-26 07:48–07:49 UTC | `cust-01` | Claude.ai / Playwright (Edge) | Search for the seed email. See batch 2 for exact text. | `list_customers` | `ui://stockroom/tool-panel/list_customers-confirm-v1.html`. The response displayed zero matching rows and “No rows to show.” | See browser console note below. | [Empty customer search](cust-01-claude-ai.png) | **Pass for widget rendering and empty state.** Seed record presence is unverified. |
| 2026-12-26 07:48–07:49 UTC | `cfg-01` | Claude.ai / Playwright (Edge) | Display currency and sales threshold. See batch 2 for exact text. | `get_company_settings` | `ui://stockroom/tool-panel/get_company_settings-confirm-v1.html`. Response displayed USD and a sales threshold of 25000. | See browser console note below. | [Company settings](cfg-01-claude-ai.png) | **Pass** |
| 2026-12-26 07:51 UTC | `team-02` | Claude.ai / Playwright (Edge) | List pending invitations. See batch 3 for exact text. | `list_pending_invitations` | `ui://stockroom/tool-panel/list_pending_invitations-confirm-v1.html`. The widget displayed one pending member invitation. Screenshot is cropped above the invitation details. | See browser console note below. | [Pending invitations](team-02-claude-ai.png) | **Pass** |
| 2026-12-26 07:51 UTC | `team-03` | Claude.ai / Playwright (Edge) | Show the selected company and role. See batch 3 for exact text. | `get_my_company` | `ui://stockroom/tool-panel/get_my_company-confirm-v1.html`. Selected company was `TEST's company`, role `admin`. | Claude reported an initial lookup before loading the tool. The subsequent widget showed a result. | [Selected company](team-03-claude-ai.png) | **Pass** |
| 2026-12-26 07:51 UTC | `team-04` | Claude.ai / Playwright (Edge) | List company memberships. See batch 3 for exact text. | `list_my_companies` | `ui://stockroom/tool-panel/list_my_companies-confirm-v1.html`. The company list and company-selection instructions rendered. | See browser console note below. | [My companies](team-04-claude-ai.png) | **Pass** |
| 2026-12-26 07:53 UTC | `prod-01` | Claude.ai / Playwright (Edge) | Find a barcode scanner under 200 USD. See batch 4 for exact text. | `find_products` | `ui://stockroom/tool-panel/find_products-confirm-v1.html`. The widget showed the full query and “No matching product descriptions found.” | The first test input lost its price during command interpolation. Retested with `200 USD`. | [Product search](prod-01-claude-ai.png) | **Pass for widget rendering and empty state.** |
| 2026-12-26 07:51–07:54 UTC | `import-02` | Claude.ai / Playwright (Edge) | Read import status for the fixture ID, then for the ID from the January orders table. See batches 3 and 4 for exact text. | `get_import_status` | Fixture ID returned “Import not found” with no widget. The existing import rendered `ui://stockroom/tool-panel/get_import_status-confirm-v1.html` and showed `finished: true`, 1 completed row and 0 failures. | The original ID was absent for this test user. | [Missing fixture](import-02-missing-claude-ai.png), [Existing import](import-02-claude-ai.png) | **Pass with the existing import ID.** The fixture ID did not render a widget. |

**Batch 1 exact prompt**

> Run these Stockroom17 read-only widget checks separately and show each tool widget. First, call get_sales_summary grouped by product from January 1 through March 31, 2026. Second, call list_orders from January 1 up to but not including February 1, 2026. Third, call show_order_form to display the order-entry form without submitting an order.

**Batch 2 exact prompt**

> Run these read-only stockroom17 checks and display each returned MCP widget. Call prepare_order for customer-1 with two units of P1, review only, never place the order. Call list_products to show the catalog. Call list_customers with search alice@example.test. Call get_company_settings to show the currency and sales threshold.

**Batch 3 exact prompt as sent**

> Run these read-only stockroom17 checks and display each returned MCP widget. Call get_my_company for the current company and role, list_my_companies for company memberships, list_pending_invitations for pending invitations, find_products with the query barcode scanner under , and get_import_status for import ID 550e8400-e29b-41d4-a716-446655440000. Please make each tool call exactly once.

**Batch 4 exact prompt**

> Two final read-only Stockroom17 checks. Call find_products with exactly this query: barcode scanner under 200 USD. Call get_import_status with importId c6291082-ec29-43b7-b0bf-e2c2a775da75 from the January orders table. Display both returned Stockroom widgets.

The explicit prompts check widget rendering after tool selection. The first `sum-01` run also tested which tool Claude picked from the open-ended prompt. Playwright captured browser console messages about the unrecognized `webrtc` Content Security Policy directive, resource HTTP 404 responses, and a focus permission policy. The passing widget runs displayed no MCP result errors. Figures are recorded as observed, with the business oracle comparison pending.

The learner signed in to one test account, confirmed by the company widget as an admin of `TEST's company`. The connector under test was `stockroom17`, configured for `https://learn-mcp-step-17.sheikhhamza.workers.dev/mcp`. The deployed commit was unverified. Playwright controlled a visible Edge window after the in-app browser connection failed. The 10 widget cases that change staging state or start jobs are outside this browser run. The second test account and learner-selected oracle comparisons remain pending.
