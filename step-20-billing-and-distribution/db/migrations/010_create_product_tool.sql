-- Product creation is restricted to organization admins by the MCP handler.
-- These table-level grants allow inserts only; forced RLS and the verified
-- per-transaction app.tenant_id continue to constrain every inserted row.
GRANT INSERT ON TABLE sales.categories, sales.products TO stockroom_connector;
