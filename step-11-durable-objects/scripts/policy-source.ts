import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { URL } from "node:url";
import { z } from "zod";
import { maxDocumentLength, splitRules } from "../src/policy-rules.ts";

export { splitRules } from "../src/policy-rules.ts";

export const fixtureCompany = z.enum(["shared", "enterprise"]);
export type FixtureCompany = z.infer<typeof fixtureCompany>;
const entry = z.strictObject({
  company: fixtureCompany,
  documentId: z.string().regex(/^[a-z0-9-]{1,64}$/),
  title: z.string().trim().min(1).max(120),
  file: z.string().regex(/^[a-z0-9-]+\.txt$/),
  audience: z.literal("all_members"),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
});
export async function approvedDocuments(
  manifest: unknown, read: (file: string) => Promise<string>,
) {
  const entries = z.array(entry).min(1).max(32).parse(manifest);
  const identities = entries.map(({ company, documentId }) => `${company}/${documentId}`);
  if (new Set(identities).size !== identities.length) throw new Error("Duplicate company and document ID in manifest.");
  return Promise.all(entries.map(async (item) => {
    const content = (await read(item.file)).replace(/\r\n?/g, "\n");
    if (!content.trim() || content.length > maxDocumentLength || content.includes("\0")) throw new Error("Invalid document size or contents.");
    if (createHash("sha256").update(content).digest("hex") !== item.digest) {
      throw new Error(`Source digest mismatch for ${item.company}/${item.documentId}. Review and update the manifest before loading.`);
    }
    return { ...item, content, rules: splitRules(content) };
  }));
}

export type ApprovedDocument = Awaited<ReturnType<typeof approvedDocuments>>[number];

const policyDir = new URL("../data/policies/", import.meta.url);
export async function loadApprovedDocuments() {
  const manifest = JSON.parse(await readFile(new URL("manifest.json", policyDir), "utf8")) as unknown;
  return approvedDocuments(manifest, (file) => readFile(new URL(file, policyDir), "utf8"));
}

