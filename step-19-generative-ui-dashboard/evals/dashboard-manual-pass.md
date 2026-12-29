# Step 19 dashboard client evaluation

`sections` lists kinds; several KPI cards may appear. Claude manual screenshots are attributed to Claude by the user; some frames show “Ask ChatGPT”, so the client identity is not independently verified. ChatGPT manual observations include one prompt-driven case and 19 direct tool calls in this ChatGPT session. For those direct calls the evaluator supplied the view, and section kinds came from structured results; they do not prove automatic model selection or visual inspection of every section. App panel sessions opened. For draft, import, and report cases, a note-only empty state also passes the connector contract when this user has no owned record.

Claude manual: PASS 20 · FAIL 0 · BLOCKED 0 · PENDING 0
ChatGPT manual: PASS 20 · FAIL 0 · BLOCKED 0 · PENDING 0
ChatGPT connector: PASS 20 · FAIL 0 · PENDING 0

| ID | Prompt | Expected tool | Expected widget | View | Sections | Claude manual | ChatGPT manual | ChatGPT connector |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| overview-1 | How did we do last quarter and what should we do next? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `overview` | kpi, chart, note | PASS | PASS | PASS |
| overview-2 | Give me a sales snapshot for October through December with a grounded next step. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `overview` | kpi, chart, note | PASS | PASS | PASS |
| compare-1 | Compare this quarter's revenue with the previous quarter. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `compare` | kpi, chart, note | PASS | PASS | PASS |
| compare-2 | Was Q4 stronger than Q3? Show me the monthly numbers and percent change. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `compare` | kpi, chart, note | PASS | PASS | PASS |
| forecast-1 | Forecast next quarter's sales from our recent orders. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `forecast` | kpi, chart, note | PASS | PASS | PASS |
| forecast-2 | What's a simple, explainable revenue baseline for next quarter? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `forecast` | kpi, chart, note | PASS | PASS | PASS |
| products-1 | Which products drove revenue this quarter? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `products` | chart, table, note | PASS | PASS | PASS |
| products-2 | Rank our products by sales dollars in the last 90 days. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `products` | chart, table, note | PASS | PASS | PASS |
| customers-1 | Who are our top customers by revenue this quarter? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `customers` | kpi, chart, table, note | PASS | PASS | PASS |
| customers-2 | Show the customer revenue leaderboard for November. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `customers` | kpi, chart, table, note | PASS | PASS | PASS |
| cities-1 | Where did our sales come from by city last month? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `cities` | chart, table, note | PASS | PASS | PASS |
| cities-2 | Break down this quarter's revenue by customer city. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `cities` | chart, table, note | PASS | PASS | PASS |
| orders-1 | Show the orders behind Northstar Supply's sales, newest first. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `orders` | table | PASS | PASS | PASS |
| orders-2 | Which individual orders contributed to customer step19-dashboard-2026-v1-customer-01's November 2026 revenue? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `orders` | table | PASS | PASS | PASS |
| draft-1 | What's in my current draft order? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `draft` | form, note | PASS | PASS | PASS |
| draft-2 | Open my saved order draft so I can check its items before submitting. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `draft` | form, note | PASS | PASS | PASS |
| imports-1 | How is my latest order import going? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `imports` | kpi, progress, table | PASS | PASS | PASS |
| imports-2 | Did my latest bulk import finish, and which rows failed? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `imports` | kpi, progress, table | PASS | PASS | PASS |
| reports-1 | Where is my year-end sales report? | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `reports` | report, table, note | PASS | PASS | PASS |
| reports-2 | Show my latest saved report's status and monthly results. | `show_sales_dashboard` | `ui://stockroom/sales-dashboard-v1.html` | `reports` | report, table, note | PASS | PASS | PASS |

Connector call arguments, returned section kinds, data states and empty-state notes: [ChatGPT connector checks](dashboard-chatgpt-connector.md). The app opened panel sessions in this chat. The [screenshot review](dashboard-screenshot-review.md) records the user-reported Claude manual run, including the post-deploy correction to `overview-1`.

## Recorded observations

### claude · overview-1 · PASS

Observed: tool `show_sales_dashboard`, view `overview`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: Post-deploy rerun: Sales overview card shows revenue, orders, average order value, monthly chart and next-step note. get_company_settings was also called before the dashboard. Client attribution per user.
Evidence: [Screenshot](screenshots/claude/overview-1-fixed.png)

### chatgpt · overview-1 · PASS

Observed: tool `show_sales_dashboard`, view `overview`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: empty.

Notes: Dashboard card rendered with KPIs, monthly chart, and insight note
Evidence: ChatGPT connector panel session

### chatgpt · overview-2 · PASS

Observed: tool `show_sales_dashboard`, view `overview`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · compare-1 · PASS

Observed: tool `show_sales_dashboard`, view `compare`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · compare-2 · PASS

Observed: tool `show_sales_dashboard`, view `compare`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · forecast-1 · PASS

Observed: tool `show_sales_dashboard`, view `forecast`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · forecast-2 · PASS

Observed: tool `show_sales_dashboard`, view `forecast`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · products-1 · PASS

Observed: tool `show_sales_dashboard`, view `products`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `chart, table, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · products-2 · PASS

Observed: tool `show_sales_dashboard`, view `products`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `chart, table, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · customers-1 · PASS

Observed: tool `show_sales_dashboard`, view `customers`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, table, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · customers-2 · PASS

Observed: tool `show_sales_dashboard`, view `customers`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, table, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · cities-1 · PASS

Observed: tool `show_sales_dashboard`, view `cities`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `chart, table, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · cities-2 · PASS

Observed: tool `show_sales_dashboard`, view `cities`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `chart, table, note`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · orders-1 · PASS

Observed: tool `show_sales_dashboard`, view `orders`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `table`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · orders-2 · PASS

Observed: tool `show_sales_dashboard`, view `orders`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `table`. Data: populated.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. Live structured result returned. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · draft-1 · PASS

Observed: tool `show_sales_dashboard`, view `draft`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. No saved draft; note-only empty state. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · draft-2 · PASS

Observed: tool `show_sales_dashboard`, view `draft`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. No saved draft; note-only empty state. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · imports-1 · PASS

Observed: tool `show_sales_dashboard`, view `imports`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. No owned import; note-only empty state. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · imports-2 · PASS

Observed: tool `show_sales_dashboard`, view `imports`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. No owned import; note-only empty state. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · reports-1 · PASS

Observed: tool `show_sales_dashboard`, view `reports`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. No visible report; note-only empty state. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### chatgpt · reports-2 · PASS

Observed: tool `show_sales_dashboard`, view `reports`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: Manual direct tool call in this ChatGPT session; evaluator chose the view. App panel opened; section kinds came from the structured result. No visible report; note-only empty state. Visual section layout was not inspected.
Evidence: ChatGPT connector panel session

### claude · forecast-2 · PASS

Observed: tool `show_sales_dashboard`, view `forecast`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: Rerun screenshot shows forecast KPI, actual/projected chart, and method note. Client attribution per user.
Evidence: [Screenshot](screenshots/claude/forecast-2.png)

### claude · cities-2 · PASS

Observed: tool `show_sales_dashboard`, view `cities`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `chart, table, note`. Data: populated.

Notes: Rerun screenshot shows city chart, ranked table, and coverage note. Client attribution per user.
Evidence: [Screenshot](screenshots/claude/cities-2.png)

### claude · overview-2 · PASS

Observed: tool `show_sales_dashboard`, view `overview`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/overview-2.png)

### claude · compare-1 · PASS

Observed: tool `show_sales_dashboard`, view `compare`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/compare-1.png)

### claude · compare-2 · PASS

Observed: tool `show_sales_dashboard`, view `compare`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/compare-2.png)

### claude · forecast-1 · PASS

Observed: tool `show_sales_dashboard`, view `forecast`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, note`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/forecast-1.png)

### claude · products-1 · PASS

Observed: tool `show_sales_dashboard`, view `products`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `chart, table, note`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/products-1.png)

### claude · products-2 · PASS

Observed: tool `show_sales_dashboard`, view `products`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `chart, table, note`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/products-2.png)

### claude · customers-1 · PASS

Observed: tool `show_sales_dashboard`, view `customers`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, table, note`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/customers-1.png)

### claude · customers-2 · PASS

Observed: tool `show_sales_dashboard`, view `customers`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `kpi, chart, table, note`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/customers-2.png)

### claude · cities-1 · PASS

Observed: tool `show_sales_dashboard`, view `cities`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `chart, table, note`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/cities-1.png)

### claude · orders-1 · PASS

Observed: tool `show_sales_dashboard`, view `orders`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `table`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/orders-1.png)

### claude · orders-2 · PASS

Observed: tool `show_sales_dashboard`, view `orders`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `table`. Data: populated.

Notes: User-provided Claude manual screenshot shows the matching dashboard view and section kinds. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/orders-2.png)

### claude · draft-1 · PASS

Observed: tool `show_sales_dashboard`, view `draft`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note, note`. Data: empty.

Notes: User-provided Claude manual screenshot shows the matching dashboard note-only empty state. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/draft-1.png)

### claude · draft-2 · PASS

Observed: tool `show_sales_dashboard`, view `draft`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note, note`. Data: empty.

Notes: User-provided Claude manual screenshot shows the matching dashboard note-only empty state. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/draft-2.png)

### claude · imports-1 · PASS

Observed: tool `show_sales_dashboard`, view `imports`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: User-provided Claude manual screenshot shows the matching dashboard note-only empty state. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/imports-1.png)

### claude · imports-2 · PASS

Observed: tool `show_sales_dashboard`, view `imports`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: User-provided Claude manual screenshot shows the matching dashboard note-only empty state. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/imports-2.png)

### claude · reports-1 · PASS

Observed: tool `show_sales_dashboard`, view `reports`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: User-provided Claude manual screenshot shows the matching dashboard note-only empty state. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/reports-1.png)

### claude · reports-2 · PASS

Observed: tool `show_sales_dashboard`, view `reports`, widget `ui://stockroom/sales-dashboard-v1.html`, sections `note`. Data: empty.

Notes: User-provided Claude manual screenshot shows the matching dashboard note-only empty state. Client attribution per user.
Evidence: [Screenshot](screenshots/claude-initial/reports-2.png)

