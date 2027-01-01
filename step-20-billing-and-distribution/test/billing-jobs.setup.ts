import { migrate } from "../scripts/database";
import { testConnections } from "../scripts/test-env";
import { withPostgres } from "../src/postgres";

export default async function setup(): Promise<void> {
  const { ownerUrl } = testConnections();
  await withPostgres(ownerUrl, () => {}, migrate);
}
