-- Why (English): Separate Workflow steps need a durable, tenant-scoped snapshot of the year's order lines.
-- Kyun (Roman Urdu): Alag Workflow steps ko saal ki order lines ka durable, tenant-scoped snapshot chahiye.
-- Does (English): Stores paged lines until totals are committed; source_prepared_at marks a complete snapshot.
-- Kya karta hai (Roman Urdu): Totals save hone tak paged lines rakhta hai; source_prepared_at complete snapshot dikhata hai.
-- If removed (English): Retries could reread changed orders and publish inconsistent or duplicate totals.
-- Agar hata dein (Roman Urdu): Retry badle hue orders dobara parh kar ghalat ya duplicate totals publish kar sakta hai.
ALTER TABLE sales.reports ADD COLUMN source_prepared_at timestamptz;

CREATE TABLE sales.report_source_lines (
  org_id text NOT NULL,
  run_id text NOT NULL,
  page_number integer NOT NULL CHECK (page_number >= 0),
  source_row_id text NOT NULL,
  item_no integer NOT NULL,
  order_id text NOT NULL,
  sold_at timestamptz NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  product_id text NOT NULL,
  product_name text NOT NULL,
  line_total numeric(20,2) NOT NULL CHECK (line_total >= 0),
  PRIMARY KEY (org_id, run_id, source_row_id, item_no),
  FOREIGN KEY (org_id, run_id) REFERENCES sales.reports (org_id, run_id) ON DELETE CASCADE
);

CREATE INDEX report_source_page ON sales.report_source_lines (org_id, run_id, page_number);

ALTER TABLE sales.report_source_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.report_source_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.report_source_lines
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, DELETE ON sales.report_source_lines TO stockroom_connector;
