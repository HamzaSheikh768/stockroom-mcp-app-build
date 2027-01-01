-- Customer creation is a deliberate connector capability for the create_customer tool.
-- RLS still limits inserted rows to the transaction's verified tenant. No update,
-- delete, truncate, sequence, or schema privileges are added.
GRANT INSERT ON TABLE sales.customers TO stockroom_connector;
