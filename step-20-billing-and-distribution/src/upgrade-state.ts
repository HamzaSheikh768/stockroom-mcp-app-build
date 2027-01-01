import { createHmac } from "node:crypto";
import { createRequestStateCodec, type ServerContext } from "@modelcontextprotocol/server";
import type { TenantContext } from "./tenant";

function codec(secret: string, tenant: TenantContext, plan: "pro" | "team") {
  if (new TextEncoder().encode(secret).length < 32) throw new Error("Upgrade state key is unavailable.");
  return createRequestStateCodec<{ plan: "pro" | "team" }>({
    key: createHmac("sha256", secret).update("step-20/upgrade-url/v1").digest(),
    ttlSeconds: 3600,
    bind: () => JSON.stringify([tenant.orgId, tenant.userId, "request_upgrade", plan]),
  });
}
const context = { mcpReq: { method: "tools/call" } } as ServerContext;

export async function mintUpgradeState(secret: string, tenant: TenantContext, plan: "pro" | "team"): Promise<string> {
  return codec(secret, tenant, plan).mint({ plan }, context);
}

export async function verifyUpgradeState(secret: string, tenant: TenantContext,
  plan: "pro" | "team", token: string): Promise<boolean> {
  try { return (await codec(secret, tenant, plan).verify(token, context)).plan === plan; }
  catch { return false; }
}
