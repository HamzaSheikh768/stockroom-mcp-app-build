CREATE TABLE sales.order_imports (
  org_id text NOT NULL,
  import_id text NOT NULL,
  user_id text NOT NULL,
  request_id text NOT NULL,
  idempotency_key text NOT NULL,
  content_hash text NOT NULL,
  row_count integer NOT NULL CHECK (row_count BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deadline timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '24 hours'),
  PRIMARY KEY (org_id, import_id),
  UNIQUE (org_id, user_id, idempotency_key)
);

CREATE TABLE sales.order_import_chunks (
  org_id text NOT NULL,
  import_id text NOT NULL,
  chunk_no integer NOT NULL CHECK (chunk_no >= 0),
  next_send_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '2 minutes'),
  claim_until timestamptz,
  claim_token text,
  exhausted_deliveries integer NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, import_id, chunk_no),
  FOREIGN KEY (org_id, import_id) REFERENCES sales.order_imports (org_id, import_id)
);

CREATE TABLE sales.order_import_rows (
  org_id text NOT NULL,
  import_id text NOT NULL,
  row_no integer NOT NULL CHECK (row_no > 0),
  chunk_no integer NOT NULL,
  raw_values jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  reason text,
  unexpected_errors integer NOT NULL DEFAULT 0 CHECK (unexpected_errors BETWEEN 0 AND 3),
  PRIMARY KEY (org_id, import_id, row_no),
  FOREIGN KEY (org_id, import_id, chunk_no) REFERENCES sales.order_import_chunks (org_id, import_id, chunk_no),
  CHECK ((status = 'failed') = (reason IS NOT NULL))
);

CREATE INDEX order_import_chunks_due ON sales.order_import_chunks (org_id, next_send_at);
CREATE INDEX order_import_rows_pending ON sales.order_import_rows (org_id, import_id, chunk_no) WHERE status = 'pending';
CREATE INDEX order_import_rows_failed ON sales.order_import_rows (org_id, import_id, row_no) WHERE status = 'failed';
CREATE INDEX order_imports_deadline ON sales.order_imports (org_id, deadline);

ALTER TABLE sales.order_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.order_imports FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.order_import_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.order_import_chunks FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.order_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.order_import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY import_tenant ON sales.order_imports USING (org_id = current_setting('app.tenant_id', true)) WITH CHECK (org_id = current_setting('app.tenant_id', true));
CREATE POLICY chunk_tenant ON sales.order_import_chunks USING (org_id = current_setting('app.tenant_id', true)) WITH CHECK (org_id = current_setting('app.tenant_id', true));
CREATE POLICY row_tenant ON sales.order_import_rows USING (org_id = current_setting('app.tenant_id', true)) WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT ON sales.order_imports TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE ON sales.order_import_chunks, sales.order_import_rows TO stockroom_connector;
