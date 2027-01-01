DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO stockroom_reader', current_database());
END $$;

GRANT USAGE ON SCHEMA sales, staging TO stockroom_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA sales, staging TO stockroom_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA sales, staging GRANT SELECT ON TABLES TO stockroom_reader;
