-- Checkout ownership is recorded in shared Neon even for an enterprise tenant.
-- The webhook knows no signed-in company, so two narrow SECURITY DEFINER
-- lookups return only the owner of a high-entropy Stripe identifier.
CREATE TABLE sales.checkout_sessions (
  org_id text NOT NULL,
  session_id text PRIMARY KEY,
  plan text NOT NULL CHECK (plan IN ('pro', 'team')),
  price_id text NOT NULL,
  subscription_id text UNIQUE,
  customer_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX checkout_sessions_company_created ON sales.checkout_sessions(org_id, created_at DESC);
ALTER TABLE sales.checkout_sessions ENABLE ROW LEVEL SECURITY;
-- Deliberately no FORCE: the migration owner can perform the narrow lookup.
CREATE POLICY tenant_isolation ON sales.checkout_sessions
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE ON sales.checkout_sessions TO stockroom_connector;

CREATE FUNCTION sales.lookup_checkout_session(p_session_id text)
RETURNS TABLE (org_id text, plan text, price_id text, subscription_id text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, sales AS $$
  SELECT s.org_id, s.plan, s.price_id, s.subscription_id
  FROM sales.checkout_sessions AS s WHERE s.session_id = p_session_id LIMIT 1
$$;
CREATE FUNCTION sales.lookup_subscription_company(p_subscription_id text)
RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, sales AS $$
  SELECT s.org_id FROM sales.checkout_sessions AS s
  WHERE s.subscription_id = p_subscription_id LIMIT 1
$$;
REVOKE ALL ON FUNCTION sales.lookup_checkout_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION sales.lookup_subscription_company(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sales.lookup_checkout_session(text) TO stockroom_connector;
GRANT EXECUTE ON FUNCTION sales.lookup_subscription_company(text) TO stockroom_connector;
