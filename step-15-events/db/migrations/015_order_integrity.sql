CREATE TABLE IF NOT EXISTS sales.order_integrity (
  org_id text NOT NULL,
  user_id text NOT NULL,
  idempotency_key text NOT NULL,
  jti text NOT NULL,
  input_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('committed')),
  order_id text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (org_id, user_id, idempotency_key),
  CONSTRAINT order_integrity_result_order_match CHECK ((result->>'orderId') = order_id),
  CONSTRAINT order_integrity_order_fk
    FOREIGN KEY (org_id, order_id)
    REFERENCES sales.orders (org_id, order_id)
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS order_integrity_jti_idx
  ON sales.order_integrity (org_id, user_id, jti);

CREATE INDEX IF NOT EXISTS order_integrity_expires_at_idx
  ON sales.order_integrity (expires_at);

ALTER TABLE sales.order_integrity ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.order_integrity FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS order_integrity_tenant ON sales.order_integrity;
CREATE POLICY order_integrity_tenant ON sales.order_integrity
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
