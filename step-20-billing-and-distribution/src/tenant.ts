import type { JWTPayload } from "jose";

export type TenantContext = {
  orgId: string;
  userId: string;
  role: "member" | "admin";
  tier: "shared" | "enterprise";
  requestId: string;
};

export type TenantDatabaseBinding = {
  readonly connectionString: string;
};

export type TenantDatabaseBindings = {
  readonly shared: TenantDatabaseBinding | undefined;
  readonly enterprise: TenantDatabaseBinding | undefined;
  readonly viaHyperdrive: boolean;
};

export type TenantDatabaseRoute = {
  readonly connectionString: string;
  readonly viaHyperdrive: boolean;
};

export type TenantEnvelope = Pick<TenantContext, "orgId" | "userId" | "requestId">;

export async function resolveTenant(
  claims: JWTPayload,
  authDb: D1Database,
  requestId: string,
): Promise<TenantContext | null> {
  const userId = typeof claims.sub === "string" && claims.sub ? claims.sub : null;
  const orgId = typeof claims.orgId === "string" && claims.orgId ? claims.orgId : null;
  if (!userId || !orgId) return null;

  let membership: { role: string } | null;
  let route: { tier: string; bindingName: string } | null;
  try {
    membership = await authDb.prepare(
    "SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
    ).bind(userId, orgId).first<{ role: string }>();
    route = await authDb.prepare(
      "SELECT tier, bindingName FROM tenantDatabase WHERE organizationId = ?1 LIMIT 1",
    ).bind(orgId).first<{ tier: string; bindingName: string }>();
  } catch {
    // Missing or unavailable registry must never turn an enterprise request into a shared request.
    return null;
  }
  if (membership?.role !== "member" && membership?.role !== "admin") return null;
  if (!route) return { orgId, userId, role: membership.role, tier: "shared", requestId };
  if ((route.tier === "shared" && route.bindingName !== "HYPERDRIVE") ||
      (route.tier === "enterprise" && route.bindingName !== "ENTERPRISE_HYPERDRIVE") ||
      (route.tier !== "shared" && route.tier !== "enterprise")) return null;
  return { orgId, userId, role: membership.role, tier: route.tier, requestId };
}

export function tenantDatabaseRoute(
  tenant: TenantContext,
  bindings: TenantDatabaseBindings,
): TenantDatabaseRoute | null {
  if (tenant.tier !== "shared" && tenant.tier !== "enterprise") return null;
  const binding = tenant.tier === "enterprise" ? bindings.enterprise : bindings.shared;
  if (!binding || typeof binding.connectionString !== "string" || binding.connectionString.length === 0) return null;
  return { connectionString: binding.connectionString, viaHyperdrive: bindings.viaHyperdrive };
}

export function tenantKey(ctx: TenantEnvelope, ...parts: string[]): string {
  return ["org", encodeURIComponent(ctx.orgId), ...parts.map(encodeURIComponent)].join(":");
}

export function tenantObjectName(ctx: TenantEnvelope): string {
  return tenantKey(ctx, "user", ctx.userId);
}

export function getUserState(namespace: DurableObjectNamespace, ctx: TenantEnvelope) {
  return namespace.get(namespace.idFromName(tenantObjectName(ctx)));
}

/** Events fan out from one object per company, never from a tool-supplied ID. */
export function companyEventsName(orgId: string): string {
  return `org:${encodeURIComponent(orgId)}:events`;
}

export function getCompanyEvents(namespace: DurableObjectNamespace, orgId: string) {
  return namespace.get(namespace.idFromName(companyEventsName(orgId)));
}

export function companyBillingName(orgId: string): string {
  return `org:${encodeURIComponent(orgId)}:billing`;
}

export function getCompanyBilling(namespace: DurableObjectNamespace, orgId: string) {
  return namespace.get(namespace.idFromName(companyBillingName(orgId))) as unknown as CompanyBilling;
}

import type { CompanyBilling } from "./company-billing";
