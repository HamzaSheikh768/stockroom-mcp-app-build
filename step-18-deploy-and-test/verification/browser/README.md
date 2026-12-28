# Level 3 browser evidence (Step 18, staging release gate)

This folder holds the level 3 evidence for the Step 18 release gate: screenshots of the deployed staging app rendered in a real browser and the notes recorded from that run. Do not add fake or mock screenshots. Sign in only as test users in test companies; the learner signs in, and the agent never types a password or secret.

## Current state

**Partial ChatGPT run recorded; the Level 3 gate is not complete.** The learner signed in to Step 18 staging and ChatGPT, and the agent drove ChatGPT with Playwright CLI. ChatGPT's plugin settings showed the exact staging URL `https://learn-mcp-step-18.sheikhhamza.workers.dev/mcp`. OR-01 and OR-05 rendered matching oracle values, but `get_my_company` later showed that ChatGPT's existing OAuth connection was the wrong company, so these do not count as Company A evidence. The order-form check also failed at client tool selection. The full 36-tool/21-widget run and the claude.ai and Claude Desktop runs remain open.

Step 17's `verification/browser/` screenshots are Step 17 evidence and must not be copied here or cited as Step 18 evidence.

## What to save

For each case run, save a PNG here named:

```text
<case-id>-<client>.png
```

For example `OR-01-claude-ai.png`. Use the client names `claude-ai`, `claude-desktop` or `chatgpt`.

Also record a row in the table below for every browser run:

| Field | What to record |
| --- | --- |
| Date (UTC) | When the browser run happened |
| Case | Oracle case ID or manual plan row |
| Server URL and commit | `https://learn-mcp-step-18.sheikhhamza.workers.dev/mcp` and `[redacted-commit]` (or the exact later release commit) |
| Browser driver | Claude in Chrome, Chrome DevTools for agents, or Playwright, plus why chosen |
| Test user / company | Which test account and company (never a password or token) |
| Prompt asked | The exact prompt |
| Tool chosen | The tool the client called |
| Widget shown | The `ui://` resource and the figures/rows visible |
| Console errors | Any browser console error, or `none` |
| Network/result errors | Any failed tool call or mismatch with the oracle, or `none` |
| Screenshot | Filename in this folder |
| Result | `pass` or `fail`, with what was wrong when it failed |

## Recorded runs

| Date (UTC) | Case | Client / driver | Test user / company | Prompt | Tool chosen | Widget shown and figures seen | Console errors | Network/result errors | Screenshot | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-27T23:24Z | OR-01 | ChatGPT / Playwright CLI | existing connected account; `get_my_company` later reported unexpected `Nova Tech's company` | What was our total sales revenue for January 2026? Show the interactive chart. | `get_sales_summary` | `ui://stockroom/sales-chart.html`; interactive January reload: one row, `$51.50` | ChatGPT host logged CSP/host errors; widget rendered and updated | Oracle value matches, but this was not the intended seeded Company A connection; stale `Opened stockroom15` / `Stockroom-5` labels also appeared | `OR-01-chatgpt.png` | **Data/widget interaction pass; connection identity must be corrected before Company A evidence** |
| 2026-12-27T23:26Z | OR-05 | ChatGPT / Playwright CLI | existing connected account; `get_my_company` later reported unexpected `Nova Tech's company` | List the orders placed in January 2026. Show the interactive table. | `list_orders` | `ui://stockroom/orders-table.html`; 4 expected rows, 21 units, `$51.50` | Same ChatGPT host errors/warnings; no widget exception | Oracle value matches, but this was not the intended seeded Company A connection; same stale client labels | `OR-05-chatgpt.png` | **Data render pass; connection identity must be corrected before Company A evidence** |
| 2026-12-27T23:29Z | order-form surface | ChatGPT / Playwright CLI | existing connected account; server reported `Nova Tech's company` | Show me the interactive order form for this company. Do not create or submit an order. | **Wrong tools:** `get_my_company`, `list_customers`, `list_products`; `show_order_form` was not selected | Company, customer and product generic tool panels; ChatGPT synthesized a non-MCP form | Same ChatGPT host errors/warnings | Wrong account/company, wrong tool selection, no `ui://stockroom/order-form-v2.html` | `order-form-chatgpt-fail.png` | **Fail; blocking for the cross-client manual gate** |
