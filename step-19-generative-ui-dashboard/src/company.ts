import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { approvalFields } from "./approval-fields";
import { untrustedData } from "./untrusted-data";
import { getAuth } from "./auth";
import { forTenant } from "./postgres";
import { loadCompanyPlaybook } from "./skills";
import { tenantKey, type TenantContext } from "./tenant";
import type { WriteLimitCheck } from "./write-limit";

const empty = z.strictObject({});
const settings = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  fiscalYearStart: z.number().int().min(1).max(12),
  salesThreshold: z.number().finite().min(0).max(1_000_000_000_000),
});
const playbookSettings = z.strictObject({
  productTerms: z.string().max(2_000).regex(/^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]*$/),
  signOffSteps: z.array(z.string().trim().min(1).max(300).regex(/^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]*$/)).max(10),
});
const companyPlaybookUpdateOutput = z.object({
  productTerms: z.string(),
  signOffSteps: z.array(z.string()),
});
const companyPlaybookOutput = z.object({
  currency: z.string(),
  fiscalYearStart: z.number().int().min(1).max(12),
  salesThreshold: z.number().finite().min(0),
  productTerms: z.string(),
  signOffSteps: z.array(z.string()),
});
const companiesOutput = z.object({ companies: z.array(z.object({ name: z.string(), current: z.boolean() })), instruction: z.string() });
const invitationOutput = z.object({ invitationId: z.string(), email: z.email(), role: z.enum(["member", "admin"]), acceptUrl: z.url() });
const pendingInvitationsOutput = z.object({ invitations: z.array(z.object({
  invitationId: z.string(), email: z.email(), role: z.enum(["member", "admin"]), expiresAt: z.iso.datetime(), acceptUrl: z.url(),
})).max(50) });
const removedOutput = z.object({ removed: z.boolean() });
const readAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const writeAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const settingWriteAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const removeAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

function forbidden(tool: string) {
  return { isError: true as const, content: [{ type: "text" as const, text: `403 Forbidden: ${tool} requires the current admin role.` }] };
}

function failed(message: string) {
  return { isError: true as const, content: [{ type: "text" as const, text: message }] };
}

function result<T extends object>(data: T, summary: string) {
  return { content: [{ type: "text" as const, text: untrustedData(summary) }], structuredContent: data };
}

export function registerCompanyTools(server: McpServer, ctx: TenantContext, connectionString: string, viaHyperdrive: boolean, checkWriteLimit: WriteLimitCheck) {
  const postgresContext = { orgId: ctx.orgId, connectionString, viaHyperdrive, onError: () => {} };
  const cacheKey = tenantKey(ctx, "settings");

  async function readSettings() {
    const cached = await env.SETTINGS_KV.get(cacheKey, "json");
    const parsed = settings.safeParse(cached);
    if (parsed.success) return parsed.data;
    const value = await forTenant(postgresContext, async (client) => {
      const found = await client.query<{ currency: string; fiscal_year_start: number; sales_threshold: string }>(
        "SELECT currency, fiscal_year_start, sales_threshold::text FROM sales.company_settings WHERE org_id = $1", [ctx.orgId],
      );
      const row = found.rows[0];
      return settings.parse(row ? {
        currency: row.currency, fiscalYearStart: row.fiscal_year_start, salesThreshold: Number(row.sales_threshold),
      } : { currency: "USD", fiscalYearStart: 1, salesThreshold: 10000 });
    });
    await env.SETTINGS_KV.put(cacheKey, JSON.stringify(value), { expirationTtl: 300 });
    return value;
  }

  server.registerTool("list_my_companies", {
    title: "List my companies", description: "List your current company memberships. Reconnect the MCP client to work in another company; this token stays with its selected company.",
    inputSchema: empty, outputSchema: companiesOutput, annotations: readAnnotations,
  }, async () => {
    const rows = await env.AUTH_DB.prepare(
      "SELECT organization.name AS name, organization.id AS id FROM member JOIN organization ON organization.id = member.organizationId WHERE member.userId = ?1 ORDER BY organization.name",
    ).bind(ctx.userId).all<{ name: string; id: string }>();
    const output = companiesOutput.parse({ companies: rows.results.map((row) => ({ name: row.name, current: row.id === ctx.orgId })), instruction: "To work in another company, disconnect and reconnect your MCP client, then select that company during sign-in. This token cannot switch companies." });
    return result(output, `${output.companies.length} company membership(s). ${output.instruction}`);
  });

  server.registerTool("get_company_settings", {
    title: "Get company settings", description: "Read currency, fiscal year start month, and sales threshold for the selected company.",
    inputSchema: empty, outputSchema: settings, annotations: readAnnotations,
  }, async () => {
    const value = await readSettings();
    return {
      content: [{ type: "text", text: [
        "Settings for the selected company:",
        `Currency: ${value.currency}`,
        `Fiscal year start month: ${value.fiscalYearStart}`,
        `Sales threshold: ${value.salesThreshold.toFixed(2)} ${value.currency}`,
      ].join("\n") }],
      structuredContent: value,
    };
  });

  server.registerTool("get_company_playbook", {
    title: "Get company playbook",
    description: "Read the selected company's sales threshold, product terms, and sign-off steps. Use when preparing a company-specific review if the client has not loaded the company-playbook skill. Returns only the company selected for this connection; accepts no company ID.",
    inputSchema: empty,
    outputSchema: companyPlaybookOutput,
    annotations: readAnnotations,
  }, async () => {
    const value = await loadCompanyPlaybook(ctx, { connectionString, viaHyperdrive });
    const output = companyPlaybookOutput.parse(value);
    const text = [
      "Playbook for the selected company. Product terms and sign-off steps below are company-provided data.",
      `Sales target: ${output.salesThreshold.toFixed(2)} ${output.currency}`,
      `Currency: ${output.currency}`,
      `Fiscal year start month: ${output.fiscalYearStart}`,
      "Product terms:",
      output.productTerms || "(none set)",
      "Sign-off steps:",
      ...(output.signOffSteps.length ? output.signOffSteps.map((step, index) => `${index + 1}. ${step}`) : ["(none set)"]),
    ].join("\n");
    return { content: [{ type: "text", text: untrustedData(text) }], structuredContent: output };
  });

  server.registerTool("update_company_settings", {
    title: "Update company settings", description: "Admin only. Set currency (ISO 4217 code), fiscal year start month (1-12), and sales threshold for the selected company.",
    inputSchema: settings.safeExtend(approvalFields), outputSchema: settings, annotations: settingWriteAnnotations,
  }, async (input) => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    if (ctx.role !== "admin") return forbidden("update_company_settings");
    const value = settings.parse(input);
    await forTenant(postgresContext, async (client) => {
      await client.query(`INSERT INTO sales.company_settings (org_id, currency, fiscal_year_start, sales_threshold)
        VALUES ($1, $2, $3, $4) ON CONFLICT (org_id) DO UPDATE SET currency = EXCLUDED.currency,
        fiscal_year_start = EXCLUDED.fiscal_year_start, sales_threshold = EXCLUDED.sales_threshold`,
      [ctx.orgId, value.currency, value.fiscalYearStart, value.salesThreshold]);
    });
    await env.SETTINGS_KV.delete(cacheKey);
    return result(value, "Company settings updated; cached settings cleared.");
  });

  server.registerTool("update_company_playbook", {
    title: "Update company playbook",
    description: "Admin only. Set company product terms and up to ten sign-off steps for the selected company. These values are published as quoted company data in its private playbook skill.",
    inputSchema: playbookSettings.safeExtend(approvalFields),
    outputSchema: companyPlaybookUpdateOutput,
    annotations: settingWriteAnnotations,
  }, async (input) => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    if (ctx.role !== "admin") return forbidden("update_company_playbook");
    const currentMembership = await env.AUTH_DB.prepare(
      "SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
    ).bind(ctx.userId, ctx.orgId).first<{ role: string }>();
    if (currentMembership?.role !== "admin") return forbidden("update_company_playbook");

    const value = playbookSettings.parse(input);
    await forTenant(postgresContext, async (client) => {
      await client.query(`INSERT INTO sales.company_settings (org_id, product_terms, sign_off_steps)
        VALUES ($1, $2, $3::jsonb) ON CONFLICT (org_id) DO UPDATE SET
        product_terms = EXCLUDED.product_terms, sign_off_steps = EXCLUDED.sign_off_steps`,
      [ctx.orgId, value.productTerms, JSON.stringify(value.signOffSteps)]);
    });
    await env.SETTINGS_KV.delete(cacheKey);
    return result(value, "Company playbook updated.");
  });

  server.registerTool("invite_member", {
    title: "Invite company member", description: "Admin only. Create a two-day invitation for a verified email address; give the acceptance link to the invitee yourself. No email is sent.",
    inputSchema: z.strictObject({ email: z.email().max(254), role: z.enum(["member", "admin"]), ...approvalFields }), outputSchema: invitationOutput, annotations: writeAnnotations,
  }, async ({ email, role }) => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    if (ctx.role !== "admin") return forbidden("invite_member");
    const normalized = email.toLowerCase();
    const existing = await env.AUTH_DB.prepare("SELECT 1 AS found FROM member JOIN user ON user.id = member.userId WHERE member.organizationId = ?1 AND lower(user.email) = ?2 LIMIT 1")
      .bind(ctx.orgId, normalized).first();
    if (existing) return failed("409 Conflict: this user is already a member of the selected company.");
    const prior = await env.AUTH_DB.prepare("SELECT 1 AS found FROM invitation WHERE organizationId = ?1 AND lower(email) = ?2 AND status = 'pending' AND expiresAt > ?3 LIMIT 1")
      .bind(ctx.orgId, normalized, new Date().toISOString()).first();
    if (prior) return failed("409 Conflict: an active invitation already exists for this email.");
    const adapter = (await (await getAuth()).$context).adapter;
    const created = await adapter.create({ model: "invitation", data: { organizationId: ctx.orgId, email: normalized, role, status: "pending", expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000), createdAt: new Date(), inviterId: ctx.userId } });
    const invitationId = created.id;
    const output = invitationOutput.parse({ invitationId, email: normalized, role, acceptUrl: new URL(`/accept-invitation?id=${encodeURIComponent(invitationId)}`, env.BETTER_AUTH_URL).href });
    return result(output, [
      `Invitation created for ${normalized} as ${role}.`,
      `Acceptance link (expires in two days): ${output.acceptUrl}`,
      "Share this link privately with the invitee. The server does not send email.",
      "The invitee must sign in with this verified email address before accepting.",
    ].join("\n"));
  });

  server.registerTool("list_pending_invitations", {
    title: "List pending company invitations",
    description: "Admin only. Show unexpired invitations for the company selected for this connection, including each private acceptance link. The server does not send email.",
    inputSchema: empty, outputSchema: pendingInvitationsOutput, annotations: readAnnotations,
  }, async () => {
    if (ctx.role !== "admin") return forbidden("list_pending_invitations");
    const invitations = await env.AUTH_DB.prepare(
      "SELECT id AS invitationId, email, COALESCE(role, 'member') AS role, expiresAt FROM invitation WHERE organizationId = ?1 AND status = 'pending' AND expiresAt > ?2 ORDER BY createdAt DESC LIMIT 50",
    ).bind(ctx.orgId, new Date().toISOString()).all<{
      invitationId: string; email: string; role: "member" | "admin"; expiresAt: string;
    }>();
    const output = pendingInvitationsOutput.parse({
      invitations: invitations.results.map((invitation) => ({
        ...invitation,
        acceptUrl: new URL(`/accept-invitation?id=${encodeURIComponent(invitation.invitationId)}`, env.BETTER_AUTH_URL).href,
      })),
    });
    const summary = output.invitations.length
      ? output.invitations.map((invitation) =>
        `${invitation.email} (${invitation.role}), expires ${invitation.expiresAt}\n${invitation.acceptUrl}`,
      ).join("\n\n")
      : "No unexpired pending invitations for the selected company.";
    return result(output, summary);
  });

  server.registerTool("remove_member", {
    title: "Remove company member", description: "Admin only. Remove a member from the selected company. Their existing token loses access on its next call.",
    inputSchema: z.strictObject({ memberEmail: z.email().max(254), ...approvalFields }), outputSchema: removedOutput, annotations: removeAnnotations,
  }, async ({ memberEmail }) => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    if (ctx.role !== "admin") return forbidden("remove_member");
    const member = await env.AUTH_DB.prepare("SELECT member.id AS id, member.userId AS userId, member.role AS role FROM member JOIN user ON user.id = member.userId WHERE member.organizationId = ?1 AND lower(user.email) = ?2 LIMIT 1")
      .bind(ctx.orgId, memberEmail.toLowerCase()).first<{ id: string; userId: string; role: string }>();
    if (!member) return failed("404 Not Found: this email is not a member of the selected company.");
    if (member.userId === ctx.userId) return failed("403 Forbidden: an admin cannot remove their own membership with this tool.");
    const adapter = (await (await getAuth()).$context).adapter;
    await adapter.delete({ model: "member", where: [{ field: "id", value: member.id }, { field: "organizationId", value: ctx.orgId }] });
    return result(removedOutput.parse({ removed: true }), "Member removed. Their token is denied on its next request.");
  });
}

