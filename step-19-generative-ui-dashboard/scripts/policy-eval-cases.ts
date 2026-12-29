import { readFile } from "node:fs/promises";
import { URL } from "node:url";
import { z } from "zod";
import type { Embedder } from "../src/embeddings.ts";
import type { Passage } from "../src/retrieval.ts";
import type { PolicyEvidence } from "../src/policy-evidence.ts";
import { fixtureCompany } from "./policy-source.ts";
import type { Observation } from "./retrieval-metrics.ts";

export const evalCaseFields = {
  id: z.string().min(1), company: fixtureCompany, query: z.string().min(1).max(600),
  variantOf: z.string().optional(),
};
const policyCase = z.object({
  ...evalCaseFields,
  expected: z.union([z.literal("abstain"), z.object({ documentId: z.string(), line: z.number().int().positive() })]),
});
type PolicyCase = z.infer<typeof policyCase>;

export async function readPolicyCases(file: string | URL) {
  const cases = z.array(policyCase).min(1).parse(JSON.parse(await readFile(file, "utf8")));
  if (new Set(cases.map(({ id }) => id)).size !== cases.length) throw new Error("Expected distinct eval IDs.");
  return cases;
}

export async function readFixedPolicyCases() {
  const cases = await readPolicyCases(new URL("../evals/retrieval.json", import.meta.url));
  if (cases.length !== 12 || fixtureCompany.options.some((company) => {
    const tenantCases = cases.filter((item) => item.company === company);
    return tenantCases.length !== 6 || tenantCases.filter((item) => item.expected === "abstain").length !== 1;
  })) {
    throw new Error("Expected six regression questions per company: five citations and one abstention.");
  }
  return cases;
}

export async function observePolicyCases(
  cases: readonly PolicyCase[], embedder: Embedder,
  lookup: (company: PolicyCase["company"], vector: number[]) => Promise<{ rows: Passage[]; stale: boolean }>,
  verifyPolicy?: PolicyEvidence,
): Promise<Observation[]> {
  const vectors = await embedder.embed(cases.map(({ query }) => query));
  const observations: Observation[] = [];
  for (const [index, item] of cases.entries()) {
    const vector = vectors[index];
    if (!vector) throw new Error("The eval embedder did not return a vector for every question.");
    const result = await lookup(item.company, vector);
    if (result.stale) throw new Error("Re-embed the Step 12 policies first.");
    const rows = verifyPolicy ? await verifyPolicy(item.query, result.rows) : result.rows;
    const effectiveScore = verifyPolicy && rows.length ? Math.min(...rows.map((row) => row.similarity)) : undefined;
    const expected = item.expected;
    const match = expected === "abstain" ? undefined : rows.find((row) =>
      row.documentId === expected.documentId && row.lineStart <= expected.line && row.lineEnd >= expected.line);
    observations.push({
      id: item.id, company: item.company, answerable: expected !== "abstain", variantOf: item.variantOf,
      topScore: effectiveScore ?? rows[0]?.similarity ?? -Infinity,
      expectedScore: match ? effectiveScore ?? match.similarity : undefined,
    });
  }
  return observations;
}

