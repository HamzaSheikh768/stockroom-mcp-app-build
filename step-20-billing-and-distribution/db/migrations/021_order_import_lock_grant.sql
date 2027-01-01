-- PostgreSQL requires UPDATE on at least one column for SELECT ... FOR UPDATE.
-- This inert column permits the connector to lock an import without granting
-- changes to its owner, content hash, row count, or deadline.
ALTER TABLE sales.order_imports ADD COLUMN lock_version integer NOT NULL DEFAULT 0;
GRANT UPDATE (lock_version) ON sales.order_imports TO stockroom_connector;
