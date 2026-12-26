# Observability

`cloudflare.config.ts` enables Workers Logs and Workers Traces separately. Both sample every request for this bootcamp Worker. `redactQueryString` is enabled for Cloudflare's recorded URLs. Deploy the config to apply it to the Worker. [Workers tracing](https://developers.cloudflare.com/workers/observability/traces/)

## One structured log line per tool call

`auditMcpCall` in `src/audit.ts` writes one structured JSON line per `tools/call` request, including confirmation requests and denials after authentication. An unauthenticated POST that declares `Mcp-Method: tools/call` also gets one line. It has no verified identity, and the Worker leaves its untrusted body unread. Use the matching Worker invocation for other malformed or pre-auth requests.

```json
{
  "event": "mcp_tool_audit",
  "company": "5d41302abc4b2a86b97…",
  "user": "2c26b46b68ffc68ff9…",
  "requestId": "6f1c1f52-6a4e-4f6e-9d6a-2f0e6f3c9a10",
  "tool": "create_order",
  "result": "ok",
  "errorType": null,
  "durationMs": 412,
  "at": "2026-12-25T09:12:44.120Z"
}
```

| Field | Meaning |
| --- | --- |
| `event` | Always `mcp_tool_audit`; filter on this to isolate tool calls |
| `company`, `user` | Stable pseudonyms derived from the verified company and user IDs. The raw IDs are omitted. `unknown` means the identity could not be verified. |
| `requestId` | Worker-generated request UUID. Search for `mcp.request_id` in the tool span or the same request ID in related queue and event logs. |
| `tool` | A registered name from the scope policy. Unrecognized or unread names appear as `invalid_or_missing`. |
| `result` | `ok`, `tool_error`, `confirmation_required`, `denied`, `rate_limited`, `server_error` or `streamed_uninspected` |
| `errorType` | Stable category: `auth`, `rate_limit`, `tool_error`, `server_error`, `streamed_uninspected`, or `null` on success/confirmation |
| `denialReason` | Optional fixed reason for an identified denial, such as `missing_scope`, `inactive_membership`, `admin_required` or `invalid_state`. |
| `durationMs` | Milliseconds from MCP request entry through authentication and response creation. Stream delivery is outside this timing. |
| `at` | ISO timestamp |

Application audit logs and custom spans omit bodies, arguments, SQL, row data, emails, tokens, connection strings, exception names supplied by callers, and raw exception messages. The audit reads a JSON response clone to classify it. Streaming responses are recorded as `streamed_uninspected` without consuming the stream. Operational logs such as `order_import_*` and `event_*` use fixed categories and can include request and resource identifiers for correlation. Tests check audit shape, redaction and denied attempts in the Workers runtime.

## Custom spans

`src/observability.ts` wraps Cloudflare's tracing API lazily so the same modules still load in Node scripts (where spans are no-ops). Spans carry only safe attributes (pseudonymous tenant, queue name, batch size, tool name, workflow name).

| Span name | Starts in | What it covers |
| --- | --- | --- |
| `mcp.request` | `src/index.ts` | Protected MCP request, including authentication denials. Find it by the audit log's `requestId`. |
| `mcp.tool_call` | `src/index.ts` | Tool handler execution, with its allowlisted tool name and request correlation ID |
| `db.tenant_lookup` | `src/index.ts` | D1 membership and tenant route lookup before tool dispatch |
| `db.transaction` | `src/postgres.ts` (`forTenant`) | One tenant transaction: connect, `set_config('app.tenant_id')`, work, commit/rollback |
| `db.postgres` | `src/postgres.ts` (`withPostgres`) | One PostgreSQL client connect → work → close |
| `db.report_transaction` | `src/postgres.ts` (`forTenantReportSnapshot`) | The repeatable-read report snapshot transaction |
| `queue.consume` | `src/index.ts` queue handler | One batch from any of the six import/event queues, with queue name and batch size |
| `queue.send` | `src/order-import.ts`, `src/events.ts`, `src/events-extension.ts` | Enqueue an import, publish or webhook retry pointer. The logical destination is recorded without the message. |
| `cron.order_import_recovery` | `src/index.ts` scheduled handler | Scheduled import recovery sweep |
| `cron.event_outbox_recovery` | `src/index.ts` scheduled handler | Scheduled event outbox recovery sweep |
| `workflow.sales_report.run` | `src/sales-report.ts` `SalesReportWorkflow.run` | One report Workflow run; each durable `step.do` appears inside it |
| `workflow.binding.*` | `src/sales-report.ts`, `src/tasks.ts` | Worker-to-Workflow `get`, `create`, `status`, `send_event` and `terminate` operations, without event payloads |

A thrown operation marks its custom span as `error` and records only the fixed exception `Error` with message `operation_failed`. For a tool that returns an error result, use `mcp_tool_audit.result` for the outcome. Active spans group nested operations in the same trace. Queue consumers and Workflow runs are separate invocations. Start with their timestamps and look for the request ID or import ID in operational logs. [Cloudflare custom spans](https://developers.cloudflare.com/workers/observability/traces/custom-spans/)

## Where to look

From the step folder, with the Cloudflare CLI logged in:

```bash
# Live tail of Worker logs (structured JSON lines arrive here)
npx cf observability tail --worker learn-mcp-step-17

# Query telemetry (logs, traces, metrics) for this Worker; see the CLI help
# for the current query syntax and limits
npx cf o11y telemetry query --help

# Verify which Worker release is serving traffic
npx cf workers deployments list --worker learn-mcp-step-17
```

Useful Workers Logs filters (in the Cloudflare dashboard → Workers & Pages → `learn-mcp-step-17` → Logs, or through the CLI query):

- `event = "mcp_tool_audit"` — every tool call.
- `event = "mcp_tool_audit" AND errorType exists` — filter for a non-null error type. For an approval failure, also check `denialReason`.
- `event = "mcp_tool_audit" AND tool = "create_order"` — inspect durations for this tool, then use the corresponding DB or binding span to identify the slow operation.
- `event = "mcp_tool_audit" AND company = "<pseudonym>"` — one company's calls (take the pseudonym from any log line; it is stable for the same org ID).
- Look up one request by `requestId`; other logs in the same request use the same ID where they carry one.

For a slow report: find the `start_sales_report`/`generate_sales_report` audit line, open its trace in Workers traces, check `workflow.sales_report.run` and `db.report_transaction` for the long span, and check the Workflow instance status in the Cloudflare dashboard. For a queue or Webhook problem: filter on `event` prefixes `order_import_` and `event_`, check the DLQ consumer logs (`order_import_exhausted_delivery`, `order_import_dlq_ownership_mismatch`, `event_publish_exhausted`, `event_webhook_retry_exhausted`), and confirm the scheduled recovery lines (`order_import_recovery_service`, `event_recovery_service`) run every five minutes.

## Metrics

The Workers dashboard and `npx cf o11y telemetry query` expose requests, errors, CPU time, queue backlog/DLQ depth and Workflow runs per Worker. Unlike logs they need no code to emit; use them to spot a spike in errors or a growing queue, then drop into logs with the `event` filters above to find which tool or tenant is affected.

## Staging telemetry check

On 2026-12-26 UTC, Cloudflare deployed Worker version `691d8cbe-2080-46bb-bd6d-942eb8dcef0d`. Two read-only requests from Claude.ai rendered their widgets. `npx cf observability tail --worker learn-mcp-step-17` streamed both `mcp_tool_audit` records. The table uses their UTC timestamps from the persisted event query.

| UTC | Tool | Result | Duration | Request ID |
| --- | --- | --- | ---: | --- |
| 08:09:59.746 | `get_sales_summary` | `ok` | 1,558 ms | `d78266d8-5186-4759-91fb-9183424c3612` |
| 08:10:14.787 | `get_company_settings` | `ok` | 1,844 ms | `832e4254-aad2-4173-a306-e6f5e259c0e9` |

`npx cf o11y telemetry query` with the `calculations` view filtered to the Worker, the deployed version, and `event = mcp_tool_audit`. Grouping by `tool` and `result` returned a count of one `ok` call per tool. The average and maximum were 1,558 ms for `get_sales_summary` and 1,844 ms for `get_company_settings`.

The `traces` view returned trace `35e87a6d0ca125158cfc52cf22a63db3` for `get_sales_summary`, with 27 spans, zero trace errors, and 1,808 ms total elapsed time. The `events` view filtered on `$metadata.traceId` showed the following parent-child relationships. The HTTP root span recorded 88 ms of CPU time.

```text
POST /mcp             1,808 ms
└── mcp.request       1,558 ms
    ├── db.tenant_lookup 482 ms
    └── mcp.tool_call    204 ms
        └── db.transaction 203 ms
            └── db.postgres 203 ms
```

The learner reported a manual **Pass** in ChatGPT. The Playwright browser returned `ERR_CONNECTION_RESET`, and a follow-up telemetry query for this Worker version returned only the two Claude.ai calls above. ChatGPT logs, traces, and metrics remain uncorrelated.

## What this does not prove

Logs and traces show what the server did, not what a client saw or whether an answer is right. A missing audit line after a crash before the `finally` block can hide the last call; in that case use the Worker request log and trace for the same request ID. Client-side widget rendering, confirmations and tool selection are covered by the eval set and manual pass in `evals/`, and business answers by `VERIFICATION.md`.
