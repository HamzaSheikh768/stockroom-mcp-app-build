export type TenantMigrationTarget = { name: "shared" | "enterprise"; url: string; devTarget: string | undefined };

export class TenantMigrationFailure extends Error {
  readonly failedTarget: string;
  readonly completedTargets: string[];

  constructor(failedTarget: string, completedTargets: string[]) {
    const completed = completedTargets.length ? `${completedTargets.join(", ")} completed; ` : "";
    super(`${completed}${failedTarget} migration failed. Check each migration ledger before retrying.`);
    this.failedTarget = failedTarget;
    this.completedTargets = completedTargets;
    this.name = "TenantMigrationFailure";
  }
}

/** Applies targets sequentially and reports partial completion without exposing target URLs. */
export async function runTenantMigrationTargets<T>(
  targets: readonly TenantMigrationTarget[],
  apply: (target: TenantMigrationTarget) => Promise<T>,
): Promise<Array<{ name: TenantMigrationTarget["name"]; result: T }>> {
  const completed: Array<{ name: TenantMigrationTarget["name"]; result: T }> = [];
  for (const target of targets) {
    try {
      completed.push({ name: target.name, result: await apply(target) });
    } catch {
      throw new TenantMigrationFailure(target.name, completed.map(({ name }) => name));
    }
  }
  return completed;
}

