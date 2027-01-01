-- The checkout owner is resolved before a tenant is selected. This definer
-- function returns only the company ID; all other fields require tenant RLS.
DROP FUNCTION sales.lookup_checkout_session(text);
ALTER TABLE sales.checkout_sessions FORCE ROW LEVEL SECURITY;

CREATE FUNCTION sales.lookup_checkout_company(p_session_id text)
RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, sales AS $$
  SELECT s.org_id FROM sales.checkout_sessions AS s
  WHERE s.session_id = p_session_id LIMIT 1
$$;
REVOKE ALL ON FUNCTION sales.lookup_checkout_company(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sales.lookup_checkout_company(text) TO stockroom_connector;

-- A global event ID can be claimed only once. Company RLS protects the ledger;
-- the narrow company lookup above remains the only pre-tenant read.
CREATE TABLE sales.billing_events (
  event_id text PRIMARY KEY,
  org_id text NOT NULL,
  event_created bigint NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE sales.billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.billing_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.billing_events
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT ON sales.billing_events TO stockroom_connector;
