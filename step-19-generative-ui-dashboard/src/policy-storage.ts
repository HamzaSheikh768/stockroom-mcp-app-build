import { type Embedder, vectorLiteral } from "./embeddings.ts";
import { type Rule } from "./policy-rules.ts";
import { forTenant, tenantQuery, type TenantContext } from "./postgres.ts";

export type PolicyDocument = {
  documentId: string;
  title: string;
  audience: "all_members";
  content: string;
  digest: string;
  rules: Rule[];
};

export class PolicyRevisionConflict extends Error {}

export async function policyRevision(ctx: TenantContext, documentId: string) {
  return forTenant(ctx, async (client) => {
    const result = await tenantQuery<{ revision: number }>(ctx, client,
      "SELECT revision FROM sales.policy_documents WHERE org_id = $1 AND document_id = $2", [ctx.orgId, documentId]);
    return result.rows[0]?.revision ?? 0;
  });
}

export async function preparePolicyPassages(document: PolicyDocument, embedder: Embedder) {
  const vectors = await embedder.embed(document.rules.map(({ content }) => content));
  if (vectors.length !== document.rules.length) throw new Error("Missing embeddings for policy rules.");
  return document.rules.map((rule, index) => ({
    line: rule.lineStart, line_end: rule.lineEnd, content: rule.content, embedding: vectorLiteral(vectors[index]!),
  }));
}

const insertDocument = `
  INSERT INTO sales.policy_documents (org_id, document_id, title, audience, content, digest)
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT (org_id, document_id)`;

export async function writePolicy(
  ctx: TenantContext, document: PolicyDocument, model: string,
  passages: Awaited<ReturnType<typeof preparePolicyPassages>>, expectedRevision?: number,
) {
  const values = [ctx.orgId, document.documentId, document.title, document.audience, document.content, document.digest];
  return forTenant(ctx, async (client) => {
    // The revision comparison is part of the write, so concurrent confirmations cannot both commit.
    const result = expectedRevision === undefined
      ? await tenantQuery<{ revision: number }>(ctx, client, `${insertDocument} DO UPDATE SET
          title = EXCLUDED.title, audience = EXCLUDED.audience, content = EXCLUDED.content, digest = EXCLUDED.digest,
          revision = sales.policy_documents.revision + 1 RETURNING revision`, values)
      : expectedRevision === 0
        ? await tenantQuery<{ revision: number }>(ctx, client, `${insertDocument} DO NOTHING RETURNING revision`, values)
        : await tenantQuery<{ revision: number }>(ctx, client, `
            UPDATE sales.policy_documents
            SET title = $3, audience = $4, content = $5, digest = $6, revision = revision + 1
            WHERE org_id = $1 AND document_id = $2 AND revision = $7 RETURNING revision`, [...values, expectedRevision]);
    const saved = result.rows[0];
    if (!saved) throw new PolicyRevisionConflict();
    await tenantQuery(ctx, client, "DELETE FROM sales.policy_passages WHERE org_id = $1 AND document_id = $2", [ctx.orgId, document.documentId]);
    await tenantQuery(ctx, client, `
      INSERT INTO sales.policy_passages (org_id, document_id, line, line_end, content, embedding_model, embedding)
      SELECT $1, $2, item.line, item.line_end, item.content, $3, item.embedding
      FROM jsonb_to_recordset($4::jsonb) AS item(line integer, line_end integer, content text, embedding vector(1024))`,
    [ctx.orgId, document.documentId, model, JSON.stringify(passages)]);
    return saved.revision;
  });
}

