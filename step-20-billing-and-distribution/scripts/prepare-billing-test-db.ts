import { readFileSync, writeFileSync } from "node:fs";
import { Client } from "pg";

const source = process.env.DATABASE_URL_DIRECT;
if (!source) throw new Error("Set DATABASE_URL_DIRECT for this Step 20 Neon branch.");
const database = "stockroom_test_step20_billing";
const client = new Client({ connectionString: source, connectionTimeoutMillis: 10_000 });
try {
  await client.connect();
  const exists = await client.query("SELECT 1 FROM pg_database WHERE datname=$1", [database]);
  if (!exists.rowCount) await client.query(`CREATE DATABASE ${database}`);
} finally { await client.end(); }

const path = ".env.test";
let contents = readFileSync(path, "utf8");
for (const name of ["TEST_DATABASE_URL_DIRECT", "TEST_DATABASE_URL"]) {
  const regex = new RegExp(`^(${name}=)([^\\r\\n]+)$`, "m");
  const match = contents.match(regex);
  if (!match) throw new Error(`${name} is absent from .env.test.`);
  const url = new URL(match[2]!);
  if (url.pathname !== "/stockroom_test" && url.pathname !== `/${database}`)
    throw new Error(`${name} does not target the expected test database.`);
  url.pathname = `/${database}`;
  contents = contents.replace(regex, `$1${url.href}`);
}
writeFileSync(path, contents, { encoding: "utf8", mode: 0o600 });
console.log(`Disposable Neon database ${database} is ready for Step 20 tests.`);
