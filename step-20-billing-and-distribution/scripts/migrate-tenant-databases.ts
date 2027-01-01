import { withPostgres } from "../src/postgres.ts";
import { runTenantMigrationTargets, TenantMigrationFailure } from "../src/tenant-migrations.ts";
import { databaseTarget, DbCommandError, ensureDevTarget, migrate, requireDirectUrl } from "./database.ts";

type MigrationTarget = { name: "shared" | "enterprise"; url: string; devTarget: string | undefined };

function targetsFromEnvironment(): MigrationTarget[] {
  const sharedUrl = process.env.DATABASE_URL_DIRECT;
  const sharedDevTarget = process.env.DEV_DATABASE_TARGET;
  if (!sharedUrl || !sharedDevTarget) {
    throw new DbCommandError("Set the shared DATABASE_URL_DIRECT and DEV_DATABASE_TARGET for a disposable local branch.");
  }
  const targets: MigrationTarget[] = [{ name: "shared", url: requireDirectUrl(sharedUrl), devTarget: sharedDevTarget }];
  const enterpriseUrl = process.env.ENTERPRISE_DATABASE_URL_DIRECT;
  if (enterpriseUrl) {
    const enterpriseDevTarget = process.env.DEV_ENTERPRISE_DATABASE_TARGET;
    if (!enterpriseDevTarget) throw new DbCommandError("Set DEV_ENTERPRISE_DATABASE_TARGET before adding the disposable enterprise database.");
    targets.push({ name: "enterprise", url: requireDirectUrl(enterpriseUrl), devTarget: enterpriseDevTarget });
  }
  const identities = targets.map(({ url }) => {
    const target = databaseTarget(url);
    return `${target.hostname}:${target.port}/${target.database}`;
  });
  if (new Set(identities).size !== identities.length) {
    throw new DbCommandError("Shared and enterprise migration targets must be different databases.");
  }
  return targets;
}

async function main(): Promise<void> {
  const targets = targetsFromEnvironment();
  // Validate the whole fleet before connecting, so a bad second target cannot leave the first migrated.
  for (const target of targets) ensureDevTarget(target.url, target.devTarget, false);
  const outcomes = await runTenantMigrationTargets(targets, async (target) =>
    withPostgres(target.url, () => {}, (client) => migrate(client)));
  for (const { name, result } of outcomes) {
    process.stdout.write(`${name}: ${result.length ? result.join(", ") : "already current"}\n`);
  }
}

try {
  await main();
} catch (error) {
  const message = error instanceof DbCommandError || error instanceof TenantMigrationFailure
    ? error.message
    : "Tenant database migrations stopped; verify local targets and migration ledgers.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

