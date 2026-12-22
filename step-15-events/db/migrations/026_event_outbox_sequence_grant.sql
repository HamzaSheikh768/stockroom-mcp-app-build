-- Step 15: the outbox id is a bigserial, so the connector role also needs USAGE
-- on its sequence. 006 revoked every sequence privilege on purpose, so a
-- sequence-backed column grants its own sequence explicitly in its migration.

GRANT USAGE, SELECT ON SEQUENCE sales.event_outbox_id_seq TO stockroom_connector;
