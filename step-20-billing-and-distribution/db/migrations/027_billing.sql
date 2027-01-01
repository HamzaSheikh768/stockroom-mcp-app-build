-- Step 20 billing metadata is tenant scoped. Usage counters live in the
-- company Durable Object; Stripe never writes to this table directly.
CREATE TABLE sales.billing_plans (
  name text PRIMARY KEY CHECK (name IN ('free', 'pro', 'team')),
  monthly_usd integer NOT NULL,
  monthly_calls integer NOT NULL,
  daily_calls integer NOT NULL,
  monthly_searches integer NOT NULL,
  monthly_imports integer NOT NULL,
  monthly_reports integer NOT NULL,
  stored_orders integer NOT NULL
);
INSERT INTO sales.billing_plans VALUES
  ('free', 0, 100, 10, 10, 0, 0, 2000),
  ('pro', 49, 3000, 150, 250, 10, 5, 25000),
  ('team', 149, 15000, 750, 1500, 50, 25, 100000);
REVOKE ALL ON sales.billing_plans FROM PUBLIC;
GRANT SELECT ON sales.billing_plans TO stockroom_connector;

CREATE TABLE sales.company_billing (
  org_id text PRIMARY KEY,
  plan text NOT NULL REFERENCES sales.billing_plans(name),
  stripe_customer_id text,
  stripe_subscription_id text,
  subscription_status text NOT NULL DEFAULT 'free',
  stripe_event_created bigint NOT NULL DEFAULT 0,
  stripe_event_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((plan = 'free') = (subscription_status NOT IN ('active', 'trialing')))
);
CREATE UNIQUE INDEX company_billing_subscription ON sales.company_billing(stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;
ALTER TABLE sales.company_billing ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_billing FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.company_billing
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE ON sales.company_billing TO stockroom_connector;
