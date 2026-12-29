import { expect, it } from "vitest";
import { runTenantMigrationTargets, TenantMigrationFailure, type TenantMigrationTarget } from "../src/tenant-migrations";

const targets: TenantMigrationTarget[] = [
  { name: "shared", url: "postgres://local/shared", devTarget: "postgres://local/shared" },
  { name: "enterprise", url: "postgres://local/enterprise", devTarget: "postgres://local/enterprise" },
];

it("records a partial migration and safely retries two disposable tenant ledgers", async () => {
  // These isolated in-memory ledgers model two disposable local targets without opening a database connection.
  const applied = new Map<string, Set<string>>([
    ["shared", new Set()],
    ["enterprise", new Set()],
  ]);
  let failEnterpriseOnce = true;
  const apply = async (target: TenantMigrationTarget) => {
    if (target.name === "enterprise" && failEnterpriseOnce) {
      failEnterpriseOnce = false;
      throw new Error("synthetic failure");
    }
    const ledger = applied.get(target.name);
    if (!ledger) throw new Error("missing synthetic ledger");
    ledger.add("009_company_settings.sql");
    return [...ledger];
  };

  await expect(runTenantMigrationTargets(targets, apply)).rejects.toMatchObject({
    name: "TenantMigrationFailure",
    failedTarget: "enterprise",
    completedTargets: ["shared"],
  } satisfies Partial<TenantMigrationFailure>);
  expect(applied.get("shared")).toEqual(new Set(["009_company_settings.sql"]));
  expect(applied.get("enterprise")).toEqual(new Set());

  await expect(runTenantMigrationTargets(targets, apply)).resolves.toEqual([
    { name: "shared", result: ["009_company_settings.sql"] },
    { name: "enterprise", result: ["009_company_settings.sql"] },
  ]);
  expect(applied.get("shared")).toEqual(new Set(["009_company_settings.sql"]));
  expect(applied.get("enterprise")).toEqual(new Set(["009_company_settings.sql"]));
});
