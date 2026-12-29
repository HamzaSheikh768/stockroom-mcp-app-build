import { parseArgs } from "node:util";
import { withPostgres } from "../src/postgres.ts";
import { companyId, DbCommandError, demoAnomalies, ensureDevTarget, migrate, requireDirectUrl, seed } from "./database.ts";

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const source = process.env.DATABASE_URL_DIRECT;
  if (!source) throw new DbCommandError("Set DATABASE_URL_DIRECT to this branch's owner connection in .env.migrate or your shell.");
  const url = requireDirectUrl(source);
  const onError = () => console.error("The administrative database connection was interrupted.");

  if (command === "migrate" && args.length === 0) {
    ensureDevTarget(url, process.env.DEV_DATABASE_TARGET, false);
    console.log({ applied: await withPostgres(url, onError, (client) => migrate(client)) });
    return;
  }
  if (command === "seed") {
    const { values } = parseArgs({ args, options: { "company-id": { type: "string" } } });
    const orgId = companyId(values["company-id"]);
    console.log({ inserted: await withPostgres(url, onError, (client) => seed(client, orgId)) });
    return;
  }
  if (command === "demo-anomalies") {
    const { values } = parseArgs({ args, options: { "allow-non-dev": { type: "boolean" } } });
    ensureDevTarget(url, process.env.DEV_DATABASE_TARGET, values["allow-non-dev"] === true);
    console.log(await withPostgres(url, onError, demoAnomalies));
    return;
  }
  throw new DbCommandError("Choose migrate, seed, or demo-anomalies.");
}

try {
  await main();
} catch (error) {
  console.error(error instanceof DbCommandError ? error.message : "The database command failed. Check its arguments and the selected branch.");
  process.exitCode = 1;
}

