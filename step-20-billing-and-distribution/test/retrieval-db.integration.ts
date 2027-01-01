import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { beforeAll, expect, test } from "vitest";
import { z } from "zod";
import { databaseTarget, migrate, seed } from "../scripts/database.ts";
import { embedCatalog, replacePolicy } from "../scripts/policy-loader.ts";
import { loadApprovedDocuments } from "../scripts/policy-source.ts";
import { printPolicyScore } from "../scripts/retrieval-metrics.ts";
import { observePolicyCases, readFixedPolicyCases } from "../scripts/policy-eval-cases.ts";
import { forTenant, withPostgres } from "../src/postgres.ts";
import { policyCandidates, registerRetrievalTools } from "../src/retrieval.ts";
import type { PolicyEvidence } from "../src/policy-evidence.ts";
import { PolicyRevisionConflict, preparePolicyPassages, writePolicy } from "../src/policy-storage.ts";
import { selectEmbedder } from "../src/embeddings.ts";

const testEmbedder = selectEmbedder(process.env.STEP08_EMBEDDER, true, async () => {
  throw new Error("Offline retrieval tests must never invoke Workers AI.");
});

const owner = process.env.TEST_DATABASE_URL_DIRECT ?? "";
const connector = process.env.TEST_DATABASE_URL ?? "";
if (!owner || !connector) {
  throw new Error("Set TEST_DATABASE_URL_DIRECT and TEST_DATABASE_URL for a disposable local pgvector database. The Step 08 CI workflow supplies both.");
}
const ownerDb = databaseTarget(owner);
const connectorDb = databaseTarget(connector);
const localHosts = ["127.0.0.1", "localhost", "[::1]"];
const remoteOptIn = process.env.ALLOW_REMOTE_RETRIEVAL_TEST === "stockroom_test_retrieval";
if (ownerDb.database !== "stockroom_test_retrieval" || ownerDb.database !== connectorDb.database ||
    ownerDb.hostname !== connectorDb.hostname || ownerDb.port !== connectorDb.port ||
    (!localHosts.includes(ownerDb.hostname) && !remoteOptIn) ||
    new URL(connector).username !== "stockroom_connector" || !new URL(connector).password) {
  throw new Error("Use a disposable stockroom_test_retrieval database and stockroom_connector login; remote use requires ALLOW_REMOTE_RETRIEVAL_TEST=stockroom_test_retrieval.");
}
const tenantIds = { shared: "retrieval-shared", enterprise: "retrieval-enterprise" } as const;
const ctx = (orgId: string, connectionString = connector) => ({ orgId, connectionString, onError: () => {} });
const documents = await loadApprovedDocuments();

const toolReply = z.object({
  result: z.object({ isError: z.boolean().optional(), structuredContent: z.unknown().optional(),
    content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional() }).optional(),
  error: z.unknown().optional(),
});

async function callRetrievalTool(
  orgId: string, name: "search_sales_policy" | "find_products", args: Record<string, unknown>,
  verifyPolicy: PolicyEvidence = async (_, rows) => rows.filter((row) => row.similarity >= 0.5),
) {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "step08-retrieval-test", version: "1.0.0" });
    registerRetrievalTools(server, ctx(orgId), testEmbedder, verifyPolicy, 0.5, 0.5);
    return server;
  });
  const response = await handler.fetch(new Request("https://example.test/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: {
        name, arguments: args,
        _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
      },
    }),
  }));
  return toolReply.parse(await response.json());
}

beforeAll(async () => {
  await withPostgres(owner, () => {}, async (client) => {
    await client.query(`
      DO $role$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_reader') THEN
          CREATE ROLE stockroom_reader LOGIN;
        END IF;
      END $role$`);
    await migrate(client);
    const rolePassword = decodeURIComponent(new URL(connector).password);
    const { rows: [statement] } = await client.query<{ sql: string }>(
      "SELECT format('ALTER ROLE stockroom_connector PASSWORD %L', $1::text) AS sql", [rolePassword]);
    await client.query(statement!.sql);
    // These stable IDs belong only to this integration fixture. Clear leftovers from an interrupted run
    // so policy revisions and passages begin from a known state on every invocation.
    const fixtureOrgIds = Object.values(tenantIds);
    await client.query("DELETE FROM sales.policy_passages WHERE org_id = ANY($1::text[])", [fixtureOrgIds]);
    await client.query("DELETE FROM sales.policy_documents WHERE org_id = ANY($1::text[])", [fixtureOrgIds]);
    await client.query(`UPDATE sales.products SET description = NULL, description_embedding = NULL,
      description_embedding_model = NULL WHERE org_id = ANY($1::text[]) AND product_id IN ('P1', 'P2', 'P3')`, [fixtureOrgIds]);
  });
  for (const document of documents) await replacePolicy(ctx(tenantIds[document.company], owner), document, testEmbedder);
}, 30_000);

test("retrieval fixed set finds 10 expected citations in the top three and abstains twice", async () => {
  const cases = await readFixedPolicyCases();
  const observations = await observePolicyCases(cases, testEmbedder, async (company, vector) => {
    const result = await policyCandidates(ctx(tenantIds[company]), vector, testEmbedder.id);
    expect(result.rows.every((row) => !row.content.includes(company === "shared" ? "20%" : "10%"))).toBe(true);
    return result;
  });
  expect(printPolicyScore("Deterministic regression", observations, 0.5)).toMatchObject({ covered: 10, abstained: 2, failures: [] });
}, 120_000);

test("policy search abstains when a highly similar rule lacks evidence and reports verifier failure", async () => {
  const question = { query: "What exchange rate applies to an approved credit account?", language: "en" };
  const reply = await callRetrievalTool(tenantIds.shared, "search_sales_policy", question, async (_, rows) => {
    expect(rows[0]?.similarity).toBeGreaterThan(0.5);
    expect(rows[0]?.content).toContain("Net 30");
    return [];
  });
  expect(reply.result?.structuredContent).toMatchObject({ passages: [], abstained: true });
  const failed = await callRetrievalTool(tenantIds.shared, "search_sales_policy", question, async () => {
    throw new Error("test verifier outage");
  });
  expect(failed.result).toMatchObject({ isError: true, structuredContent: {
    passages: [], error: { code: "evidence_unavailable", retryable: true },
  } });
});

test("policy search cites only the active company's rule and abstains on unrelated questions", async () => {
  const question = { query: "Can I offer a first-time buyer 15% off?", language: "en" };
  for (const [orgId, ownLimit, otherLimit] of [
    [tenantIds.shared, "10%", "20%"],
    [tenantIds.enterprise, "20%", "10%"],
  ] as const) {
    const reply = await callRetrievalTool(orgId, "search_sales_policy", question);
    expect(reply.result?.isError).not.toBe(true);
    expect(reply.result?.structuredContent).toMatchObject({
      abstained: false,
      passages: [{ documentId: "sales-policy", lineStart: 3, lineEnd: 3, similarity: 1, content: expect.stringContaining(ownLimit) }],
    });
    expect(reply.result?.content?.[0]?.text).toContain('"documentId": "sales-policy"');
    expect(reply.result?.content?.[0]?.text).toContain('"lines": "3"');
    expect(reply.result?.content?.[0]?.text).toContain(ownLimit);
    expect(JSON.stringify(reply)).not.toContain(otherLimit);
  }

  const mismatched = await callRetrievalTool(tenantIds.shared, "search_sales_policy", { ...question, orgId: tenantIds.enterprise });
  expect(mismatched.error !== undefined || mismatched.result?.isError === true).toBe(true);
  expect(JSON.stringify(mismatched)).not.toContain("20%");

  const unrelated = await callRetrievalTool(tenantIds.shared, "search_sales_policy", { query: "What is the capital of France?", language: "en" });
  expect(unrelated.result?.structuredContent).toMatchObject({
    passages: [], abstained: true,
    message: expect.stringContaining("Say the policies do not cover this question."),
  });
});

test("connector cannot see another company; pooled context resets on commit and rollback", async () => {
  await withPostgres(connector, () => {}, async (client) => {
    for (const end of ["COMMIT", "ROLLBACK"] as const) {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantIds.shared]);
      const visible = await client.query("SELECT DISTINCT org_id FROM sales.policy_passages ORDER BY org_id");
      expect(visible.rows).toEqual([{ org_id: tenantIds.shared }]);
      await client.query(end);
      const reset = await client.query("SELECT nullif(current_setting('app.tenant_id', true), '') AS org_id");
      expect(reset.rows).toEqual([{ org_id: null }]);
    }
    expect((await client.query("SELECT org_id FROM sales.policy_passages")).rows).toEqual([]);
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantIds.enterprise]);
    expect((await client.query("SELECT DISTINCT org_id FROM sales.policy_passages")).rows).toEqual([{ org_id: tenantIds.enterprise }]);
    const hidden = await client.query("DELETE FROM sales.policy_passages WHERE org_id = $1", [tenantIds.shared]);
    expect(hidden.rowCount).toBe(0);
    await expect(client.query("DELETE FROM sales.policy_documents")).rejects.toMatchObject({ code: "42501" });
    await client.query("ROLLBACK");
  });
});

test("failed replacement rolls back revision and deleted passages", async () => {
  const document = documents.find(({ company }) => company === "shared")!;
  const route = ctx(tenantIds.shared, owner);
  const snapshot = () => forTenant(route, async (client) => {
    const { rows } = await client.query(`
      SELECT d.revision, p.line, p.content
      FROM sales.policy_documents d JOIN sales.policy_passages p USING (org_id, document_id)
      WHERE d.org_id = $1 AND d.document_id = $2 ORDER BY p.line`, [route.orgId, document.documentId]);
    return rows;
  });
  const before = await snapshot();
  expect(before).not.toHaveLength(0);
  const duplicate = document.rules[0]!;
  await expect(replacePolicy(route, { ...document, rules: [duplicate, duplicate] }, testEmbedder)).rejects.toMatchObject({ code: "23505" });
  expect(await snapshot()).toEqual(before);
});

test("connector can replace its own policy but cannot replay a revision or modify another company's passages", async () => {
  const fixture = documents.find(({ company }) => company === "shared")!;
  const shared = ctx(tenantIds.shared);
  const enterprise = ctx(tenantIds.enterprise);
  const document = { ...fixture, documentId: "connector-policy-write" };
  const passages = await preparePolicyPassages(document, testEmbedder);
  expect(await writePolicy(shared, document, testEmbedder.id, passages, 0)).toBe(1);
  expect(await writePolicy(enterprise, document, testEmbedder.id, passages, 0)).toBe(1);
  expect(await writePolicy(shared, document, testEmbedder.id, passages.slice(0, 1), 1)).toBe(2);
  await expect(writePolicy(shared, document, testEmbedder.id, passages, 1)).rejects.toBeInstanceOf(PolicyRevisionConflict);
  const [question] = await testEmbedder.embed(["Can a first-time buyer get a discount?"]);
  const other = await policyCandidates(enterprise, question!, testEmbedder.id);
  expect(other.rows.find(({ documentId }) => documentId === document.documentId)?.revision).toBe(1);
});

test("product ranking preserves edited descriptions and excludes another company's catalog", async () => {
  const shared = ctx(tenantIds.shared, owner);
  const enterprise = ctx(tenantIds.enterprise, owner);
  await withPostgres(owner, () => {}, async (client) => {
    await seed(client, shared.orgId);
    await seed(client, enterprise.orgId);
  });
  for (const [route, description] of [
    [shared, "Packing tape for sealed parcels."],
    [enterprise, "Packing tape for insulated containers."],
  ] as const) {
    await forTenant(route, async (client) => {
      await client.query("UPDATE sales.products SET description = $2 WHERE org_id = $1 AND product_id = 'P1'",
        [route.orgId, description]);
    });
    expect(await embedCatalog(route, testEmbedder)).toBe(3);
  }
  const result = await callRetrievalTool(shared.orgId, "find_products", { query: "packing tape", language: "en" });
  expect(result.result?.structuredContent).toMatchObject({
    products: [{ productId: "P1", description: "Packing tape for sealed parcels.", similarity: 1 }],
  });
  expect(result.result?.content?.[0]?.text).toContain('"productId": "P1"');
  expect(result.result?.content?.[0]?.text).toContain("Packing tape for sealed parcels.");
  expect(JSON.stringify(result)).not.toContain("insulated");
});
