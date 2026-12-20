# Step 14 notes

Live server: https://learn-mcp-step-14.sheikhhamza.workers.dev/mcp
Route: On my own
Hours: 2.5
Time spent: Read the Step 14 README and the MCP Tasks docs, made a plan, then built the Tasks extension support, the large-report confirmation and the TaskStatus widget. Tested in Claude, ChatGPT and with raw MCP calls, fixed the issues that came up, and verified the deployed Worker.

The Step 14 Worker is connected in Claude and ChatGPT as `learn-mcp-step-14`. It runs the MCP endpoint, the order-import queues and scheduled recovery job inherited from Step 13, and its own sales-report Workflow exposed as an MCP task. This step uses its own Worker, Workflow, queue names, auth database, Neon branch and Hyperdrive routes so earlier steps remain separate.

## Done When

- [x] `generate_sales_report` creates a Workflow run and returns a task handle immediately; `tasks/get` reports progress and the finished report, `tasks/update` answers input requests, and `tasks/cancel` terminates the Workflow run.
- [x] Task status and results are read only by the same company and the starter: `tasks/get`, `tasks/update` and `tasks/cancel` refuse another company's task with `-32602 Task not found`.
- [x] Large reports (more than 250 orders in the report year) pause in `input_required` with a `confirm-large-report` elicitation. Accepting continues the run, declining cancels it, and only the starter may answer.
- [x] The `TaskStatus` widget shows progress and then the saved report.
- [x] `start_sales_report`, `get_report_status` and `approve_report` stay as the fallback tools; `generate_sales_report` returns a clear error on clients that do not declare the Tasks extension.
- [x] `SalesReportWorkflow` and migration `024_tasks.sql` (task and input-request tables) are deployed on the production branch.
- [x] A normal 2026 report for the connected company completed: 645.00 USD across 12 months, 3 products and 3 customers, after an admin approval.
- [x] A large report (258 orders) paused in `input_required`: decline cancelled it, accept continued to approval and completed with 2535.00 USD.
- [x] Cross-company refusal checked live between Claude and ChatGPT, and in `test/tenancy/tasks.test.ts`.
- [x] `npm run typecheck` passed, and `test/tenancy/tasks.test.ts` passed (2 tests: cross-company refusal and cancellation terminates the Workflow).
- [x] Client support status recorded under [Client support status](#client-support-status) below: Claude and ChatGPT do not declare Tasks yet, so the fallback tools are used there.
- [x] Runtime-authority test: the starter is removed while the task waits in `input_required`; their next request is refused with 403, and an active admin checking the task sees it cancelled with a clear reason (`no longer a member`) and the Workflow terminated.
- [x] `claude.png` and `chatgpt.png` committed in this step's folder showing the report run finishing in each client (with the Tasks support note).
- [x] Tagged `step-14-done`, pushed, and the submission form is updated.

## IN MY WORDS

This step showed me how an MCP task wraps a Cloudflare Workflow so a long report can run beyond one tool call. The task handle is the Workflow instance ID, so any of the stateless Workers can answer for it, and progress, results and cancellation all come from the same durable run. I also learned that the Tasks extension is negotiated per client: Claude and ChatGPT did not declare it yet, so `generate_sales_report` correctly refused and the fallback tools handled the report there. Testing the deployed server caught a missing migration and a task ledger that never became terminal, which I fixed.

## Build and decisions

`generate_sales_report` starts the Step 13 `SalesReportWorkflow` and returns a task handle immediately. The task ID is the report `runId`, which is also the Workflow instance ID. `tasks/get` maps the Workflow instance's status and current stage to a task state (`working`, `input_required`, `completed`, `cancelled` or `failed`), `tasks/cancel` terminates the Workflow instance, and a completed task's result carries the saved report summary. The fallback tools `start_sales_report`, `get_report_status` and `approve_report` remain for clients without Tasks support, and `generate_sales_report` returns a clear error pointing to them when the caller does not declare the extension.

Task state lives in Neon in `sales.report_tasks` and `sales.report_input_requests` (migration `024_tasks.sql`) through a persistent `TaskStore` in `src/tasks.ts`, so it survives requests and is shared across Workers. Every call re-checks the caller's current D1 membership and role for the task's company, and only the user who started the task may answer its input requests. A task ID from another company gets `-32602 Task not found` from `tasks/get`, `tasks/update` and `tasks/cancel`, and that refusal does not change the other company's Workflow or report.

When the report year has more than 250 orders, the task pauses in `input_required` with a `confirm-large-report` elicitation. Accepting (`confirmLargeReport: true`) continues the run; declining cancels it. Report approval for publishing still goes through `approve_report` by an active company admin, and the Workflow re-checks that role before publishing. The `TaskStatus` widget polls `get_report_status` as a tool call because it cannot call the protocol method `tasks/get` directly.

Two deployed issues were found and fixed: migration `024_tasks.sql` had not been applied to the production Neon branch, so task creation failed until `npm run db:migrate` ran; and a completed task's ledger row stayed `working`, letting a late `tasks/cancel` relabel a completed task as cancelled. Now `tasks/get` persists the terminal state and `tasks/cancel` leaves a finished task unchanged. For runtime authority, when a task is waiting in `input_required` and its starter is no longer a company member, an active member's `tasks/get` (or an `tasks/update` attempt) cancels the task, report and Workflow with a clear reason instead of leaving it open.

## Client support status

- **Claude (claude.ai / Claude Desktop):** does not declare the MCP Tasks extension yet (Tasks is blank for Claude in the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix)). `generate_sales_report` returns "This client does not declare the MCP Tasks extension. Use start_sales_report and get_report_status instead." and creates nothing. The fallback tools work in Claude.
- **ChatGPT (custom MCP server):** the Tasks extension is not declared either, so the fallback tools (`start_sales_report`, `get_report_status`, `approve_report`) were used there and work.
- **Tasks protocol (`tasks/get`, `tasks/update`, `tasks/cancel`):** verified on the deployed Worker with raw JSON-RPC calls and in `test/tenancy/tasks.test.ts` (3 tests passing). A Tasks-capable client can use the task tools directly.

## Task run checks

| Run | Company | Orders | Observed result |
| --- | --- | --- | --- |
| `6a6951d8-51ff-4e8c-8cae-79134aa20d03` | Stockroom Retail (Claude) | 48 | Published: 645.00 USD; Packing Tape 360.00, Mailer 189.00, Shelf Label 96.00; North Market 243.00, Maple Supply 135.00, Union Retail 267.00. Started with key `cross-company-test-001` through the fallback tools. |
| `1baad2d4-5b83-4758-84a7-42f366913d37` | Stockroom Retail (Claude) | 48 | Left `awaiting_approval`, `approved_by` null, after ChatGPT (Sheikh's company) tried `get_report_status` and `approve_report` on it. Started with key `cross-company-test-002`. |

Deployed Worker checks run with temporary synthetic users and OAuth clients, removed afterwards:

| Check | Result |
| --- | --- |
| Normal report task (2026) | Stages `read-year-orders-in-pages` → `save-report-to-neon` → `wait-for-report-approval` → approved → `completed`; revenue 645.00 USD. |
| Cross-company `tasks/get`, `tasks/update`, `tasks/cancel` | All refused with `-32602 Task not found`; the original company's task unchanged. |
| `tasks/cancel` on a working task | Workflow `terminated`; report and task `cancelled`. |
| `tasks/cancel` after a task completed | Task stayed `completed`; report stayed `published`. |
| Large report (258 orders > 250) | `input_required` with `confirm-large-report`; decline → `cancelled`; accept → waits for approval → approved → `completed`, revenue 2535.00 USD. |
| Live cross-company between clients | ChatGPT got "The report was not found." from `get_report_status` and "The report is not awaiting approval." from `approve_report`; the report stayed `awaiting_approval`. |

All three companies started with 0 orders, products and customers, so each was seeded from the `stockroom-demo` template with `npm run db:seed -- --company-id <companyId>`: 3 customers, 3 products, 48 orders and 60 order items per company, all dated 2026.

## Local setup

Run commands from `step-14-tasks`:

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run deploy
```

Keep `.dev.vars` and `.env.*` files out of Git. Deploy with the step's `scripts/deploy.ts` path. Apply Neon migrations with `npm run db:migrate`; migration `024_tasks.sql` must be applied before testing tasks against the deployed Worker.

## Progress

### 2026-12-20

- Deployed the Step 14 Worker and connected it in Claude and ChatGPT.
- Seeded the three companies with 48 orders each for 2026 after their report counts came back as 0.
- Found and fixed the missing `024_tasks.sql` migration on the production Neon branch.
- Found and fixed the task ledger staying `working` after completion, which allowed a late cancel to overwrite a completed task.
- Ran deployed checks for the normal report, cross-company refusal, cancellation, late cancel and the large-report confirmation (decline and accept).
- Claude started report `1baad2d4` in Stockroom Retail's company and kept it `awaiting_approval`; ChatGPT, in Sheikh's company, was refused both `get_report_status` and `approve_report` for it.

### 2026-12-21

- Added the runtime-authority check for a task waiting in `input_required`: when an active company member checks the task after its starter was removed, the task, report and Workflow are cancelled with a clear reason. `src/tasks.ts` now does this in `get()` and `update()`, and `test/tenancy/tasks.test.ts` covers it with temporary 260-order data that is removed afterwards.
- Ran the typecheck and `test/tenancy/tasks.test.ts`: 3 tests passed.

## Reflection

- What I learned: I learned how the MCP Tasks extension maps a durable Workflow run to a task handle, with progress through `tasks/get`, answers through `tasks/update` and cancellation through `tasks/cancel`, and how client capability negotiation decides between task tools and fallback tools.
- What was hard and how I got past it: The deployed tests showed a missing migration and a task ledger that never became terminal, so a late cancel could overwrite a completed task. I checked the live database and Workflow status, fixed the store sync and redeployed. The client support matrix and real client responses explained why `generate_sales_report` was refused in Claude.
- What I will learn next on my own: I will continue with Step 15 and learn how Events extend tasks and workflows.
