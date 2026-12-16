import { expect, it } from "vitest";
import { tenantKey, tenantObjectName, type TenantEnvelope } from "../src/tenant";

const context: TenantEnvelope = { orgId: "company:one", userId: "user/two", requestId: "request-three" };

it("prefixes and escapes KV keys with the verified company", () => {
  expect(tenantKey(context, "settings")).toBe("org:company%3Aone:settings");
  expect(tenantKey(context, "notes", "draft:one")).toBe("org:company%3Aone:notes:draft%3Aone");
});

it("scopes Durable Object names to both company and user", () => {
  expect(tenantObjectName(context)).toBe("org:company%3Aone:user:user%2Ftwo");
  expect(tenantObjectName({ ...context, orgId: "company:two" })).not.toBe(tenantObjectName(context));
});
