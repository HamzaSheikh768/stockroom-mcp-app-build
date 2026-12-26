-- Reports are company-owned business data; FORCE RLS keeps even the table owner
-- inside the verified tenant set by the shared Neon transaction helper.
CREATE TABLE sales.reports (
  org_id text NOT NULL,
  run_id text NOT NULL,
  starter_user_id text NOT NULL,
  idempotency_key text NOT NULL,
  report_year integer NOT NULL CHECK (report_year BETWEEN 2000 AND 2100),
  status text NOT NULL CHECK (status IN (
    'queued', 'running', 'awaiting_approval', 'approval_delivery_pending',
    'published', 'refused', 'approval_timed_out', 'failed'
  )),
  current_stage text NOT NULL,
  approval_expires_at timestamptz,
  approved_by text,
  summary jsonb,
  failure_message text,
  prepared_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, run_id),
  UNIQUE (org_id, starter_user_id, idempotency_key)
);

CREATE INDEX reports_company_created ON sales.reports (org_id, created_at DESC, run_id);

-- Page aggregates are both Workflow input and the final pageable report data.
-- Keeping them avoids returning every customer/product in one MCP response.
CREATE TABLE sales.report_page_totals (
  org_id text NOT NULL,
  run_id text NOT NULL,
  page_number integer NOT NULL CHECK (page_number >= 0),
  dimension text NOT NULL CHECK (dimension IN ('month', 'product', 'customer')),
  item_key text NOT NULL,
  label text NOT NULL,
  total numeric(20,2) NOT NULL,
  PRIMARY KEY (org_id, run_id, page_number, dimension, item_key),
  FOREIGN KEY (org_id, run_id) REFERENCES sales.reports (org_id, run_id) ON DELETE CASCADE
);

CREATE INDEX report_totals_lookup ON sales.report_page_totals
  (org_id, run_id, dimension, item_key, page_number);

ALTER TABLE sales.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.reports
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE sales.report_page_totals ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.report_page_totals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.report_page_totals
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON sales.reports TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.report_page_totals TO stockroom_connector;
