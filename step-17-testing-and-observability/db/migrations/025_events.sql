-- Step 16: transactional outbox for MCP Events.
-- A business change and its event land in one Neon transaction. The queue only
-- marks rows published; no webhook or push delivery can roll an order back.

CREATE TABLE IF NOT EXISTS sales.event_outbox (
  id           bigserial     PRIMARY KEY,
  org_id       text          NOT NULL,
  event_id     text          NOT NULL CHECK (event_id <> ''),
  event_name   text          NOT NULL CHECK (event_name IN ('order.created', 'sales.threshold_reached')),
  dedupe_key   text,
  payload      jsonb         NOT NULL,
  occurred_at  timestamptz   NOT NULL DEFAULT now(),
  created_at   timestamptz   NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS event_outbox_event_id
  ON sales.event_outbox (org_id, event_id);

-- One crossed threshold per company, month and configured threshold value.
CREATE UNIQUE INDEX IF NOT EXISTS event_outbox_threshold_once
  ON sales.event_outbox (org_id, event_name, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS event_outbox_pending
  ON sales.event_outbox (org_id, id)
  WHERE published_at IS NULL;

ALTER TABLE sales.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.event_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.event_outbox
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON sales.event_outbox TO stockroom_connector;

COMMENT ON TABLE sales.event_outbox IS 'MCP Events outbox, one company-scoped row per published domain event';
COMMENT ON COLUMN sales.event_outbox.dedupe_key IS 'Threshold replay key: YYYY-MM:thresholdCents; NULL for order.created';
COMMENT ON COLUMN sales.event_outbox.published_at IS 'Watermark set by the queue after the event is safe to read';
