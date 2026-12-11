import { databaseTarget } from "./database.ts";

export function testConnections() {
  const variables = ["TEST_DATABASE_URL_DIRECT", "TEST_DATABASE_URL"] as const;
  const missing = variables.filter((name) => !process.env[name]?.trim());
  if (missing.length) throw new Error(`Missing test-only environment variables: ${missing.join(", ")}.`);
  const [ownerUrl, readerUrl] = variables.map((name) => process.env[name]!);
  const owner = databaseTarget(ownerUrl!);
  const reader = databaseTarget(readerUrl!);
  const directHostname = (hostname: string) => hostname.replace(/-pooler\./, ".");
  if (owner.pooled || !/^stockroom_test_[a-z0-9_]+$/.test(owner.database)
      || owner.database !== reader.database || owner.hostname !== directHostname(reader.hostname) || owner.port !== reader.port) {
    throw new Error("Test URLs must target the same disposable stockroom_test_<run_id> database, using a direct owner endpoint.");
  }
  return { ownerUrl: ownerUrl!, readerUrl: readerUrl! };
}
