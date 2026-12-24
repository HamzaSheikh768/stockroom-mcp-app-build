import { readFile } from "node:fs/promises";

const source = await readFile("src/sales.ts", "utf8");
const allTenantQueries = source.match(/\btenantQuery\s*\(/g) ?? [];
const scopedTenantQueries = source.match(/\btenantQuery\s*\(\s*(?:ctx|db)\s*,\s*client\s*,/g) ?? [];
const tenantTransactions = source.match(/\bforTenant\s*\(\s*(?:ctx|db)\s*,\s*async\s*\(client\)/g) ?? [];

if (/\bclient\.query\s*\(/.test(source) || /\bwithPostgres\s*\(/.test(source)) {
  throw new Error("Sales business SQL must not bypass tenantQuery or forTenant.");
}
if (allTenantQueries.length === 0 || scopedTenantQueries.length !== allTenantQueries.length || tenantTransactions.length === 0) {
  throw new Error("Sales queries must pass ctx and client to tenantQuery inside forTenant transactions.");
}

console.info("Sales query guard passed.");

