import { readFile } from "node:fs/promises";
import { URL } from "node:url";
import { z } from "zod";
import { productKeywordPredicate } from "../src/catalog-keywords.ts";
import type { Embedder } from "../src/embeddings.ts";
import { forTenant, tenantQuery, type TenantContext } from "../src/postgres.ts";
import { productCandidates } from "../src/retrieval.ts";

export async function compareProductCodes(ctx: TenantContext, embedder: Embedder) {
  const path = new URL("../evals/product-code.json", import.meta.url);
  const cases = z.array(z.object({ query: z.string().min(1), expectedProductId: z.string().min(1) })).length(3)
    .parse(JSON.parse(await readFile(path, "utf8")));
  const vectors = await embedder.embed(cases.map(({ query }) => query));
  const comparisons: {
    query: string;
    expectedProductId: string;
    keywords: string[];
    semantic: string[];
    exactFirst: string[];
  }[] = [];
  for (const [index, item] of cases.entries()) {
    const embedding = vectors[index];
    if (!embedding) throw new Error("Missing product-code embedding.");
    const keywords = await forTenant(ctx, async (client) => {
      const { rows } = await tenantQuery<{ productId: string }>(ctx, client, `
        SELECT p.product_id AS "productId"
        FROM sales.products p JOIN sales.categories category USING (org_id, category_id)
        WHERE p.org_id = $1 AND ${productKeywordPredicate(2)}
        ORDER BY p.name, p.product_id LIMIT 5`, [ctx.orgId, `%${item.query}%`]);
      return rows.map(({ productId }) => productId);
    });
    const { rows, stale } = await productCandidates(ctx, embedding, embedder.id);
    if (stale) throw new Error("Re-embed the Step 08 catalog first.");
    const semantic = rows.map(({ productId }) => productId);
    comparisons.push({
      ...item, keywords, semantic,
      exactFirst: [...new Set([...keywords, ...semantic])].slice(0, 5),
    });
  }
  const topOne = (strategy: "keywords" | "semantic" | "exactFirst") => comparisons
    .filter((item) => item[strategy][0] === item.expectedProductId).length;
  return { comparisons, queries: cases.length, topOne: { keywords: topOne("keywords"),
    semantic: topOne("semantic"), exactFirst: topOne("exactFirst") } };
}

