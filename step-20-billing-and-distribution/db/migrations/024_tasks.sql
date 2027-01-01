-- Step 14: durable state for the MCP Tasks extension.
-- The report remains the business record; report_tasks is the task ledger that
-- owns task lifetime, principal binding and input requests. Both are tenant scoped.

-- Extend the report lifecycle with the two pause/cancel states used by Tasks.
ALTER TABLE sales.reports DROP CONSTRAINT IF EXISTS reports_status_check;
ALTER TABLE sales.reports
  ADD CONSTRAINT reports_status_check CHECK (status IN (
    'queued', 'running', 'awaiting_approval', 'approval_delivery_pending',
    'published', 'refused', 'approval_timed_out', 'failed',
    'awaiting_input', 'cancelled'
  ));

CREATE TABLE IF NOT EXISTS sales.report_tasks (
  org_id           text        NOT NULL,
  run_id           text        NOT NULL,
  tool_name        text        NOT NULL,
  starter_user_id  text        NOT NULL,
  client_can_elicit boolean    NOT NULL DEFAULT false,
  principal        text        NOT NULL,
  ttl_ms           bigint      NOT NULL DEFAULT 604800000,
  poll_interval_ms bigint      NOT NULL DEFAULT 5000,
  status           text        NOT NULL DEFAULT 'working'
    CHECK (status IN ('working', 'input_required', 'completed', 'failed', 'cancelled')),
  status_message   text,
  result           jsonb,
  error            jsonb,
  input_requests   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, run_id),
  FOREIGN KEY (org_id, run_id) REFERENCES sales.reports (org_id, run_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS report_tasks_company_created ON sales.report_tasks (org_id, created_at DESC, run_id);

ALTER TABLE sales.report_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.report_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.report_tasks
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON sales.report_tasks TO stockroom_connector;

-- One durable row per input request. The answer is written by tasks/update and
-- read by the Workflow before it continues.
CREATE TABLE IF NOT EXISTS sales.report_input_requests (
  org_id         text        NOT NULL,
  run_id         text        NOT NULL,
  request_key    text        NOT NULL,
  method         text        NOT NULL,
  params         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  answered_at    timestamptz,
  answer_user_id text,
  response       jsonb,
  delivered_at   timestamptz,
  PRIMARY KEY (org_id, run_id, request_key),
  FOREIGN KEY (org_id, run_id) REFERENCES sales.reports (org_id, run_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS report_input_requests_company_run ON sales.report_input_requests (org_id, run_id);

ALTER TABLE sales.report_input_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.report_input_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.report_input_requests
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON sales.report_input_requests TO stockroom_connector;

COMMENT ON TABLE sales.report_tasks IS 'MCP Tasks ledger: one company-scoped task per sales report run';
COMMENT ON COLUMN sales.report_tasks.principal IS 'Company identity bound at creation; tasks/* from another principal fails closed';
COMMENT ON TABLE sales.report_input_requests IS 'Durable elicitation answers used by a paused sales report task';
