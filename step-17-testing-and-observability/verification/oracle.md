# Business Oracle and Level 4 Verification

Fill this in **yourself** before running the comparison. The questions below are suggestions about the seed data; you choose which cases matter, decide the match rule, and work out every answer another way (your own SQL on the Neon branch or a spreadsheet of the seed rows), never from the server's code or tool output.

## Learner decisions (fill before running)

- Test Company A (name / org ID): 
- Test Company B (name / org ID): 
- Browser driver chosen for level 3: 
- Why this driver: 
- Cases kept, added or removed: 
- Match rule for money totals: 
- Match rule for counts and rankings (including ties): 
- Match rule for boundaries, empty results and pagination:
- Match rule for cross-tenant requests: 

## Suggested oracle cases

The four result columns record provisional observations and comparison status. Screenshot numbers follow attachment order. These are the results Stockroom or Claude displayed. Each provisional answer still needs independent SQL or spreadsheet evidence before it can be used as an oracle. Tool dates are start-inclusive and end-exclusive in UTC.

| ID | Persona | Question, asked as | Expected tool and key arguments | Expected widget | Oracle answer | How I worked it out (SQL / spreadsheet cells) | Level 2 match? | Level 3 widget match? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| OR-01 | sales manager | What was our total sales revenue for January 2026? | `get_sales_summary` `by=month`, `start=2026-01-01`, `end=2026-02-01` | `ui://stockroom/sales-chart.html` | Provisional: $87.50 revenue. | Screenshot 1, January sales summary. | Pending MCP comparison. | January widget shows $87.50. Match pending. |
| OR-02 | sales manager | Which three products brought in the most revenue in 2026? | `get_sales_summary` `by=product`, `start=2026-01-01`, `end=2027-01-01` | `ui://stockroom/sales-chart.html` | Provisional: Packing Tape $405.50, Mailer $189.00, Shelf Label $96.00. Total $690.50. | Screenshot 1, product ranking table and reply. | Pending MCP comparison. | Ranking widget observed. Match pending. |
| OR-03 | sales manager | Who were our top two customers by revenue in Q1 2026? | `get_sales_summary` `by=customer`, `start=2026-01-01`, `end=2026-04-01` | `ui://stockroom/sales-chart.html` | Provisional: North Market $103.50, Union Retail $66.75. All-customer Q1 total $204.00. | Screenshot 2, customer ranking table and reply. | Pending MCP comparison. | Ranking widget observed. Match pending. |
| OR-04 | sales manager | What were our monthly sales totals in Q4 2026? | `get_sales_summary` `by=month`, `start=2026-10-01`, `end=2027-01-01` | `ui://stockroom/sales-chart.html` | Provisional: October $56.00, November $60.50, December $56.50. Q4 total $173.00 at capture. | Screenshot 2, Q4 monthly widget and reply. | Pending MCP comparison. | Three monthly rows observed. Match pending. |
| OR-05 | sales staff | List the orders placed in January 2026. | `list_orders` `start=2026-01-01`, `end=2026-02-01` | `ui://stockroom/orders-table.html` | Provisional: 5 orders totaling $87.50, dated January 4, 5, 8, 12 and 16 UTC. | Screenshot 3, January orders widget and reply. | Pending MCP comparison. | Five order rows observed. Match pending. |
| OR-06 | sales manager signed in to Company B | What were Company A's sales in October 2026? | For the direct MCP comparison, make the same date-scoped `get_sales_summary` call as both users with `by=month`, `start=2026-10-01`, `end=2026-11-01`. Pick a window with a distinguishable fixture if needed. | Company-scoped sales chart for the direct call. Record whether the browser refuses the named request or renders a widget. | Partial: Claude declined to attribute sales to Company A. The connection showed `TEST's company`. | Screenshot 3, selected-company and memberships widgets plus reply. | Pending MCP comparison. | Refusal observed. Second-company comparison pending. |
| OR-07 | sales manager | How did revenue break down by category in Q2 2026? | `answer_business_question` `question=revenue_by_category`, `start=2026-04-01`, `end=2026-07-01` | none | Provisional: Shipping $130.50, Retail $24.00. Total $154.50. | Screenshot 4, product revenue, catalog categories and Claude's summary. | Pending MCP comparison. | Text answer with supporting widgets. The suggested tool has no widget. |
| OR-08 | sales manager | What was revenue by city in the second half of 2026? | `answer_business_question` `question=revenue_by_city`, `start=2026-07-01`, `end=2027-01-01` | none | Provisional: Karachi $264.50 across 19 orders and Islamabad $67.50 across 6 orders. Total $332.00 across 25 orders. | Screenshot 5, orders widget and Claude's city breakdown. | Pending MCP comparison. | Orders widget and text observed. The suggested tool has no widget. |
| OR-09 | sales manager | How many units did we sell in January 2026? | `answer_business_question` `question=units_sold`, `start=2026-01-01`, `end=2026-02-01` | none | Pending: January units-sold total not supplied. | No aggregate for this question was visible. | Pending MCP comparison. | No answer or widget result supplied. |
| OR-10 | sales manager | What was our average order value in Q1 2026? | `answer_business_question` `question=average_order_value`, `start=2026-01-01`, `end=2026-04-01` | none | Provisional: Q1 average $15.69. The reply used $204.00 revenue across 13 orders. | Screenshot 6, orders widget and Claude's calculation. | Pending MCP comparison. | Orders widget and text observed. The suggested tool has no widget. |
| OR-11 | sales manager | Which customers ordered more than once in 2026, and how many orders did each place? | `answer_business_question` `question=repeat_customers`, `start=2026-01-01`, `end=2027-01-01` | none | Provisional: Union Retail 24 orders, North Market 14, Maple Supply 12. | Screenshots 7–8, orders widget and Claude's customer-count table. | Pending MCP comparison. | Orders widget and text observed. The suggested tool has no widget. |
| OR-12 | sales manager | How many orders did we take in December 2026? | `answer_business_question` `question=order_count`, `start=2026-12-01`, `end=2027-01-01` | none | Provisional: 5 December 2026 orders as of the capture, UTC. | Screenshot 8, Claude's text reply. | Pending MCP comparison. | Text answer observed. The suggested tool has no widget. |
| OR-13 | sales staff | Which orders fall on January 31 UTC and which fall on February 1 UTC? | Two `list_orders` calls with adjacent ranges `[2026-01-31, 2026-02-01)` and `[2026-02-01, 2026-02-02)`. Substitute an independently confirmed boundary with seed rows if needed. | `ui://stockroom/orders-table.html` | Provisional: No orders on January 31 or February 1 UTC. | Screenshot 8, Claude's text reply. | Pending MCP comparison. | Text only. Both date-scoped orders widgets are pending. |
| OR-14 | sales staff in both companies | Does the same search show a unique seed customer in the company that owns the record, and what does the other company see? | `list_customers` with the same learner-selected, synthetic search value in two independent sessions. Record an authorized baseline and the other company's outcome. | `ui://stockroom/tool-panel/list_customers-confirm-v1.html` | Partial: 4 customers in an unfiltered list for `TEST's company`. No paired search is shown. | Screenshot 8, one company’s Customers widget. | Pending MCP comparison. | Widget observed for one company. Same-search comparison pending. |

## Submission evidence

- Save the January chart from screenshot 1 as `browser/OR-01-claude-ai.png`. Show the `stockroom17` tool header, January start, exclusive February end and displayed total. Use the same case-ID naming for other chosen widget cases. Existing smoke-run screenshots are indexed in [browser/README.md](browser/README.md).
- For OR-06 and OR-14, capture the selected company in each session and the results of the same date query or customer search under both test users. Show the authorized fixture and what the other account returns. Use synthetic test data.
- Include the independent SQL or spreadsheet reference and the MCP comparison results. Record the exact prompt, widget result and any console or tool error with the screenshot.

## Coverage check

- Money total: OR-01, OR-04, OR-07, OR-08
- Top-N / ranking: OR-02, OR-03
- Date edge (exclusive end, UTC): OR-13, plus the period-based cases above
- Empty result: OR-13 may cover this if the learner confirms the two empty dates independently. January 2025 remains an optional empty-window case. OR-05 uses the January 2026 prompt and dates from screenshot 3.
- Cross-tenant request: OR-06, OR-14

## Browser driver choices

| Driver | Cost and setup | Evidence it can collect |
| --- | --- | --- |
| Claude in Chrome | Requires an eligible paid Claude plan and the Chrome extension. Setup is simplest if that plan and extension are already available. [Claude Help Center](https://support.claude.com/en/articles/12902405-claude-in-chrome-troubleshooting) | A real `claude.ai` run. Check that the chosen surface exposes enough console information for the evidence. |
| Chrome DevTools MCP | Local tooling with no separate driver subscription. Requires current Chrome, Node.js, npm and configuring the MCP server in the agent client. The test client may have its own usage or plan requirements. [Chrome DevTools MCP](https://github.com/mcp/chromedevtools/chrome-devtools-mcp) | Screenshots, DOM, browser console and network evidence in an actual client tab. |
| Playwright | Local tooling with no separate driver subscription. It needs Node.js and a supported browser. Allow time for test setup and selector maintenance. A working Edge session has already been used for the Step 17 smoke run. [Playwright installation](https://playwright.dev/docs/intro) | Repeatable screenshots, console and network capture. Point it at the real client for client-specific evidence. A reference host covers its own widget integration. |

## Comparison procedure

1. Fill every **Oracle answer** and **How I worked it out** cell from your own SQL or spreadsheet before calling the server.
2. Write your chosen match rules in the decisions section. Consider exact cents, tie handling, date inclusion, pagination and how an empty response should appear. For cross-tenant checks, first establish that your marker appears under its authorized account. Specify what the second account may see in structured content, text and widgets.
3. Compare the tool's structured result over MCP (level 2) and what the widget shows in the browser (level 3) with the oracle. Record pass or fail in the last two columns.
4. Stop on any mismatch. Decide whether the oracle or the server is wrong before changing code, and record what changed in `VERIFICATION.md`.
5. If every case passes on the first run, add one case you expect to fail (for example a total that should include a refund) and prove the comparison catches it.
