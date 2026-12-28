# Step 18 written project defence

This is a written technical explanation of the Step 18 staging build. It was drafted with AI assistance for the learner to review and correct. It is **not** a screen recording or a claim that the bootcamp's recorded-defence requirement has been met.

## 1. It works: evidence and limits

The Step 18 staging Worker serves the remote MCP endpoint at `https://learn-mcp-step-18.sheikhhamza.workers.dev/mcp`. The staging `/sign-in` smoke check returned HTTP 200; an unauthenticated `/mcp` request returned HTTP 401, as expected. The learner reported completing all 30 manual cases in claude.ai, Claude Desktop and ChatGPT with Company B. The [case-by-case record](evals/manual-pass.md) identifies which results have screenshots and which rest on the learner's report. Those manual runs are separate from automated CI checks.

For an example of a visible result, the [Claude.ai sales-summary screenshot](verification/claude-ai/01-summary-month.png) shows the chart and table produced by `get_sales_summary`. It predates the later 2026 top-customer seed. After that seed, a separate database read verified that both staging companies have the same four top-customer totals: $15 million, $12 million, $10 million and $8 million. The sales widget has not been independently rerun against those new totals in this record.

Production has not been deployed or smoke tested. The [release verification record](VERIFICATION.md) distinguishes historical checks from the remaining release gate.

## 2. One tool end to end: `get_sales_summary`

1. The client asks for a summary grouped by month, product or customer, with an inclusive UTC start and exclusive UTC end. In [src/sales.ts](src/sales.ts), `summaryInput` validates the group and date range with Zod. The tool has no company ID input.
2. The request reaches the `/mcp` handler in [src/index.ts](src/index.ts). Authentication supplies verified claims; `resolveTenant` in [src/tenant.ts](src/tenant.ts) checks the user's current D1 company membership and role. The selected company is taken from those claims, not from the model's arguments.
3. `registerAppTool("get_sales_summary", …)` in `src/sales.ts` calls `getSalesSummary` with that tenant context. It maps `by=month`, `by=product` or `by=customer` to the corresponding report query and validates the output schema.
4. The read runs through [src/postgres.ts](src/postgres.ts). The transaction sets `app.tenant_id` for Postgres row-level security. `tenantQuery` additionally requires the first SQL parameter to match the selected company and requires an `org_id` predicate. The Worker connects through its staging Hyperdrive binding.
5. The tool returns both structured totals and readable text. Its MCP App metadata selects the sales-chart widget, which calls the tool and renders a chart and table. The model can also use the text result when a client does not render the widget.

## 3. Tenant-isolation decision

The company comes from a verified token and a fresh D1 membership check. Business queries bind that company ID and Postgres enforces row-level security within a transaction. This gives two checks at the database boundary: the query must ask for the selected company, and the database session is scoped to that company. Background operations carry their tenant envelope and recheck authority before consequential actions.

The [staging oracle](verification/oracle.md) records a two-company check: each company's connector-role read saw its own original seed orders and zero orders from the other company. The cross-tenant marker check also returned the marker only to its owner. Those results were recorded before the later 2026 data addition; the old 48-order revenue oracle must be recalculated before reuse. The [input-validation test](test/input-validation.test.ts) also rejects an attempted `orgId` field in an order tool input.

## 4. A change made after testing

Widget write actions initially exposed inconsistent confirmation behavior. The Step 18 fix makes widget-linked destructive tools return a proposal first, then requires the user to type the action word and press the widget's final confirmation button. The proposal is bound to the initiating user and company. The same approach covers policy `PUBLISH`; a wrong word is refused. The [confirmation implementation](src/destructive-confirmation.ts), [widget panel](src/widgets/tool-panel.tsx) and [focused tests](test/destructive-confirmation.test.ts) show the change. A live ChatGPT check observed a refused wrong-word `CLEAR`, then a successful correct-word `CLEAR`.

## Review before submission

- Check these explanations against the exact code and release commit you submit.
- Keep the manual client pass labelled as learner-reported and the production release labelled as pending until independently completed.
- The bootcamp's [submission rules](../SUBMITTING.md#10-defend-your-project) require a short screen recording with the learner's voice for Step 18. This written file can support that explanation but does not satisfy the recorded-defence requirement by itself.
