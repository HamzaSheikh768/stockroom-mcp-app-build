import { forTenant, tenantQuery, type TenantContext } from "../src/postgres.ts";
import { type Embedder, vectorLiteral } from "../src/embeddings.ts";
import { preparePolicyPassages, writePolicy } from "../src/policy-storage.ts";
import type { ApprovedDocument } from "./policy-source.ts";

export async function replacePolicy(ctx: TenantContext, document: ApprovedDocument, embedder: Embedder) {
  return writePolicy(ctx, document, embedder.id, await preparePolicyPassages(document, embedder));
}

const demoDescriptions: Record<string, string> = {
  P1: "Adhesive packing tape seals seams on cardboard and corrugated shipping boxes.",
  P2: "A lightweight padded mailer protects small parcels in the post.",
  P3: "A shelf label displays an item name or price on a retail shelf.",
};

export async function embedCatalog(ctx: TenantContext, embedder: Embedder) {
  const products = await forTenant(ctx, async (client) => {
    const result = await tenantQuery<{ product_id: string; name: string; description: string | null }>(ctx, client,
      "SELECT product_id, name, description FROM sales.products WHERE org_id = $1 ORDER BY product_id", [ctx.orgId]);
    return result.rows.flatMap(({ product_id, name, description }) => {
      const legacyDemoTape = product_id === "P1" && name === "Packing Tape" &&
        description === "Adhesive packing tape seals cartons securely for shipping.";
      const selected = description === null || legacyDemoTape ? demoDescriptions[product_id] : description;
      return selected ? [{ product_id, original: description, description: selected }] : [];
    });
  });
  const embeddings = await embedder.embed(products.map(({ description }) => description));
  if (embeddings.length !== products.length) throw new Error("Missing catalog embeddings.");
  const payload = products.map((product, index) => ({ ...product, embedding: vectorLiteral(embeddings[index]!) }));
  if (!payload.length) return 0;
  return forTenant(ctx, async (client) => {
    const result = await tenantQuery(ctx, client, `
      UPDATE sales.products p SET description = item.description, description_embedding = item.embedding::vector,
        description_embedding_model = $2
      FROM jsonb_to_recordset($3::jsonb) AS item(product_id text, original text, description text, embedding text)
      WHERE p.org_id = $1 AND p.product_id = item.product_id AND p.description IS NOT DISTINCT FROM item.original`,
    [ctx.orgId, embedder.id, JSON.stringify(payload)]);
    return result.rowCount ?? 0;
  });
}

