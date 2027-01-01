import { forTenant } from "../../src/postgres";

/** Give a disposable test company enough allowance, then restore its prior plan. */
export async function useTestPlan(ownerUrl: string, orgId: string, plan: "pro" | "team"): Promise<() => Promise<void>> {
  const context = { orgId, connectionString: ownerUrl, onError: () => {} };
  const before = await forTenant(context, async (client) =>
    (await client.query<{ plan: string; subscription_status: string }>(
      "SELECT plan,subscription_status FROM sales.company_billing WHERE org_id=$1", [orgId])).rows[0]);
  await forTenant(context, (client) => client.query(`INSERT INTO sales.company_billing (org_id,plan,subscription_status)
    VALUES ($1,$2,'active') ON CONFLICT (org_id) DO UPDATE SET plan=EXCLUDED.plan,subscription_status='active'`,
  [orgId, plan]));
  return async () => {
    if (before) await forTenant(context, (client) => client.query(
      "UPDATE sales.company_billing SET plan=$2,subscription_status=$3 WHERE org_id=$1",
      [orgId, before.plan, before.subscription_status]));
    else await forTenant(context, (client) => client.query("DELETE FROM sales.company_billing WHERE org_id=$1", [orgId]));
  };
}
