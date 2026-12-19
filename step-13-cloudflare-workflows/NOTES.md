# Step 13 notes

Live server: https://learn-mcp-step-13.sheikhhamza.workers.dev/mcp
Route: On my own
Hours: 3.30
Practice: 1 C, 2 B, 3 A, 4 D, 5 B, 6 B, 7 A, 8 C, 9 D, 10 C, 11 C, 12 A, 13 D, 14 B, 15 D
Time spent: Read the Step 13 README first, then checked the official docs quickly. Next, I made a plan using the Dr. Gilsdorf method, reviewed the plan, and then built and tested the feature. I fixed the issues that came up and tested the result in Claude and ChatGPT.

The Step 13 Worker is connected in Claude and ChatGPT as StockroomMCP-13. It runs the MCP endpoint, the order-import queues and scheduled recovery job inherited from Step 12, and its own sales-report Workflow. This step uses its own Worker, Workflow, queue names, auth database, Neon branch and Hyperdrive routes so earlier steps remain separate.

## Done When

- [x] `SalesReportWorkflow` is deployed with its own binding `SALES_REPORT_WORKFLOW` and name `learn-mcp-step-13-sales-report`.
- [x] `start_sales_report` creates a report run for the selected company and returns a run ID and idempotency key.
- [x] `get_report_status` reports the current status and stage of a run for the caller's company only.
- [x] `approve_report` records an admin's approval so the waiting Workflow publishes the report.
- [x] The Workflow runs its steps: read the year's orders in pages, compute month, product and customer totals, save the report to Neon, wait for approval, then publish.
- [x] A 2024 report completed end to end for my company: started, waited for approval, and published with a revenue total of 92,883.74 USD across 12 months, 14 products and 12 customers.
- [x] The report year validation was fixed: the schema now accepts 2000 to 2100 and the handler rejects future years per request, so the module-level date bug that produced 1970 is gone.
- [x] Reported by the user: `npm run typecheck` passed after the changes.
- [x] Tenant isolation and runtime-authority tests (demoting the approver before publish) are checked and passing.
- [x] `claude.png` and `chatgpt.png` are committed in this step's folder showing a report started, checked until it finishes, and approved (the current draft images are still named `claude-report-draft.png` and `chatgpt-report-draft*.png`).
- [x] Tagged `step-13-done`, pushed, and the submission form is updated.

## IN MY WORDS

This step taught me how a Cloudflare Workflow keeps long report work moving without blocking a tool call. The report has ordered steps, each with its own retries and timeout, and it can wait for a real admin approval for up to 24 hours before publishing. When the report year came back as 1970, I learned that a default value computed at Worker startup can be wrong because the module runs before the request, so the fix was to validate the year at request time. I also learned that a tool can still work while its interactive widget is hidden.

## Build and decisions

The Workflow class `SalesReportWorkflow` extends `WorkflowEntrypoint`. One Workflow instance handles one report run. Its steps are: read the year's orders in pages, compute month, product and customer totals, save the report and page totals to Neon, wait for an `approve-report` event for up to 24 hours, publish the approved report, or record a timeout or failure. Every step has retries with exponential backoff and its own timeout, so a slow step does not take the whole run down.

The report tables live in Neon with row-level security forced on. Every query is scoped by `org_id` and the tenant helper sets the tenant per transaction. The status and approval tools refuse runs that belong to another company. The Workflow re-checks the approver's membership and role before publishing, in case the user was removed or demoted while the run was waiting.

The report year schema accepts 2000 to 2100, and the handler rejects a year in the future per request. This fixed a bug where a module-level `new Date().getUTCFullYear()` evaluated to 1970 during Worker cold start and produced a 1970 report. The fix was deployed and the live Worker now rejects future years with a clear message.

The 15 tool views the client UI should show are listed in `src/tool-ui-config.ts`. Tools outside that list stay registered and callable but have no widget, so the server keeps working while the client shows only the selected app views.

## Report run checks

| Run | Year | Observed result |
| --- | --- | --- |
| `b0322fc4-c6f1-44c4-a326-760120fc17f7` | 2024 | Published: 92,883.74 USD across 12 months, 14 products and 12 customers. |

The published run was started with idempotency key `3457c41a-2a36-49c4-83e7-42d19dcb6655`. The approval was sent from the connected client and the Workflow resumed and published the report.

## Local setup

Run commands from `step-13-cloudflare-workflows`:

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run deploy
```

Keep `.dev.vars` and `.env.*` files out of Git. Deploy with the step's `scripts/deploy.ts` path so the widget bundle is not rebuilt during deployment. A deploy from this machine shows exit code 1 in PowerShell because of stderr noise, but the Cloudflare CLI reports "Deploy complete" and the new version is current.

## Progress

### 2026-12-18

- The Step 13 Worker was deployed and connected in Claude and ChatGPT. The connected tool inventory showed 33 tools.
- Added realistic 2024, 2025 and 2026 sales data for the five companies so every report year has real orders to read.
- Started a 2024 report and left it waiting for approval; the run reached `awaiting_approval` and the approval was later delivered.
- The report was approved and published with a total of 92,883.74 USD across 12 months, 14 products and 12 customers.

### 2026-12-19

- Found that `start_sales_report` returned a 1970 report year because the default year was computed when the Worker module loaded. Changed the schema to accept 2000 to 2100 and added a per-request future-year check in the handler.
- Rebuilt and deployed the Worker. The bundle was checked to contain the 2000 to 2100 range and the future-year message, and a schema parse test accepted 2024, 2025 and 2026.
- Reduced the tool UI configuration to the 15 selected tools and added `list_my_companies`. Later added UI entries for `list_pending_invitations` and `prepare_order` on request, bringing the UI-linked tools to 17.
- Re-added the `toolUiUri` helper and `ToolUiName` type that were missing from `tool-ui-config.ts`, then the typecheck passed and the Worker was deployed again.

## Reflection

- What I learned: I learned to build a Cloudflare Workflow with ordered steps, retries and an approval wait, and to validate input at request time instead of module load time.
- What was hard and how I got past it: In my case the report tools had a few issues, such as the 1970 report year. I fixed them and tested the result, so this step was not hard overall.
- What I will learn next on my own: I will continue with Step 14.
