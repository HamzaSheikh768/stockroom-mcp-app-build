# Which screen for which question

Stockroom tools can show a screen in chats that support MCP Apps. Read this when choosing a tool for a follow-up during a monthly sales review. The same tools return text and structured data when a screen is unavailable.

| The user wants to… | Call | What appears |
| --- | --- | --- |
| See a trend or compare months | `get_sales_summary` with `by: "month"`, `start`, `end` | Sales chart with monthly bars and a summary table. |
| See leading products or customers | `get_sales_summary` with `by: "product"` or `by: "customer"` | Sales chart and summary table for the selected grouping. |
| Inspect the orders behind a figure | `list_orders` with the relevant `start`/`end` and, when known, `customerId` or `productId` | Orders table with filters and pagination. |
| Check order count, average order value, units, or repeat buyers | `answer_business_question` with a supported `question`, `start`, `end` | No widget; give the reported figure or short list in the reply. |
| Check a sales rule | `search_sales_policy` with an English `query` and `language: "en"`, if the tool is available | No widget; cite a supporting document and lines, or say evidence is insufficient. |
| Enter a follow-up order the user explicitly requested | `show_order_form` with any known `customerId` and `items` | An order form; no order is created by opening it. |

## Dates, results, and follow-ups

- For sales summaries and reports, `start` and `end` are UTC dates in `YYYY-MM-DD` form. The start is inclusive and the end is exclusive. Use `2026-12-01` through `2027-01-01` for December 2026. A range must be positive and at most 366 days.
- For `list_orders`, supply both dates or neither. The default page has 20 orders and the maximum is 50. Keep the same filters and pass `nextCursor` unchanged to continue. `totalMatching` counts all matching orders, not only the visible page.
- A sales summary returns at most 50 grouped rows. A product or customer chart may therefore omit smaller groups. Do not describe those rows as a complete ranking or their sum as the company's entire revenue unless the result supports it.
- `answer_business_question` supports `monthly_revenue`, `top_products`, `top_customers`, `revenue_by_category`, `revenue_by_city`, `order_count`, `average_order_value`, `units_sold`, `repeat_customers`, and `recent_orders`. It does **not** offer `lapsed_customers` or `unsold_products`; do not claim those findings from a single chart or partial order page.
- One chart per review is usually enough. Reuse the numbers already returned; call another grouping or tool when the user asks a new question that needs it. If screens do not render, show a short Markdown table with the same figures.

## Order form boundary

`show_order_form` is read-only. `prepare_order` checks the draft and returns server-priced lines, a reviewed USD total, an integrity token, and an idempotency key. Show the total and wait for the user's explicit confirmation before `create_order`. If the customer or items change, prepare again. An uncertain submission can be retried with the same idempotency key. A recommendation in a review is not permission to create an order.
