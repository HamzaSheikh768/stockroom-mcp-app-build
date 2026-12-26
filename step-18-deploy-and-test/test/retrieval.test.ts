import { createHash } from "node:crypto";
import { describe, expect, test, vi } from "vitest";
import { embeddingVector, selectEmbedder, testModelId, vectorDimensions, workersAiEmbedder } from "../src/embeddings.ts";
import { workersAiPolicyEvidence } from "../src/policy-evidence.ts";
import { configuredCutoff, languageIssue, readablePolicyResult, readableProductResult } from "../src/retrieval.ts";
import { approvedDocuments, loadApprovedDocuments, splitRules } from "../scripts/policy-source.ts";
import { calibrate, score } from "../scripts/retrieval-metrics.ts";
import { retrievalTargets } from "../scripts/retrieval-targets.ts";

describe("Step 08 retrieval", () => {
  test("puts actual cited passages and product records in the readable MCP response", () => {
    const policy = readablePolicyResult("Read the cited rules before answering.", [{
      documentId: "sample-policy", title: "Sample sales policy", content: "New customers may receive up to 10% off.",
      lineStart: 3, lineEnd: 3, revision: 1, similarity: 0.8,
    }]);
    expect(policy).toContain('"documentId": "sample-policy"');
    expect(policy).toContain('"lines": "3"');
    expect(policy).toContain("New customers may receive up to 10% off.");
    const product = readableProductResult("Matching catalog candidates found.", [{
      productId: "P2", name: "Mailer", description: "A lightweight padded mailer protects small parcels.", similarity: 0.7,
    }]);
    expect(product).toContain('"productId": "P2"');
    expect(product).toContain("A lightweight padded mailer protects small parcels.");
    expect(readablePolicyResult("No policy passage supports an answer.", [])).toBe("No policy passage supports an answer.");
  });

  test("keeps the physical line range and continuation of one rule", () => {
    const rules = splitRules("# Returns\n\n1. Returns need an invoice.\n   Exceptions require manager approval.\n2. Opened goods cannot be returned.");
    expect(rules[0]).toEqual({ lineStart: 3, lineEnd: 4, content: "Returns need an invoice.\nExceptions require manager approval." });
    expect(rules[1]?.lineStart).toBe(5);
    expect(() => splitRules("1. Rule\nUnmarked continuation")).toThrow();
  });

  test("accepts both reviewed fixture documents", async () => {
    const documents = await loadApprovedDocuments();
    expect(documents.map((document) => document.company)).toEqual(["shared", "enterprise"]);
    expect(documents[0]?.rules[0]?.content).toContain("10%");
    expect(documents[1]?.rules[0]?.content).toContain("20%");
  });

  test("rejects unreviewed text or audience before ingestion", async () => {
    const text = "1. Keep the receipt.\n";
    const manifest = { company: "shared", documentId: "returns", title: "Returns", file: "returns.txt",
      audience: "all_members", digest: createHash("sha256").update(text).digest("hex") };
    const read = vi.fn(async () => text);
    await expect(approvedDocuments([{ ...manifest, audience: "admin_only" }], read)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
    await expect(approvedDocuments([], read)).rejects.toThrow();
    await expect(approvedDocuments([manifest], async () => "1. Different rule.")).rejects.toThrow("digest");
  });

  test("routes English queries only and keeps reason codes distinct", () => {
    expect(languageIssue({ language: "en", query: "Is Net 30 okay?" })).toBeUndefined();
    expect(languageIssue({ language: "unknown", query: "?" })?.code).toBe("language_uncertain");
    expect(languageIssue({ language: "ur-Latn", query: "chhoot kitni hai" })?.code).toBe("unsupported_language");
    expect(languageIssue({ language: "en", query: "छूट कितनी है?" })?.code).toBe("unsupported_language");
    expect(languageIssue({ language: "en", query: "کتنی رعایت؟" })?.code).toBe("unsupported_language");
  });

  test("validates vector length, range, norm and response count", async () => {
    const vector = Array.from({ length: vectorDimensions }, (_, index) => Number(index === 0));
    expect(embeddingVector(vector)).toHaveLength(1024);
    expect(() => embeddingVector(vector.slice(1))).toThrow();
    expect(() => embeddingVector(vector.map(() => 0))).toThrow();
    expect(() => embeddingVector([Infinity, ...vector.slice(1)])).toThrow();
    expect(() => embeddingVector([1e100, ...vector.slice(1)])).toThrow();
    await expect(workersAiEmbedder(async () => ({ data: [vector] })).embed(["one", "two"])).rejects.toThrow("count");
    await expect(workersAiEmbedder(async () => ({ data: [[1, 2]] })).embed(["one"])).rejects.toThrow("1,024");
    await expect(workersAiEmbedder(async () => ({ data: [["not a number"]] })).embed(["one"])).rejects.toThrow("1,024");
  });

  test("selects deterministic embeddings from the test environment without invoking the binding", async () => {
    const run = vi.fn(async () => { throw new Error("Remote bindings must stay off."); });
    const embedder = selectEmbedder(process.env.STEP18_EMBEDDER, true, run);
    const input = ["Can I offer a first-time discount?", "What is the capital of France?"];
    const first = await embedder.embed(input);
    expect(embedder.id).toBe(testModelId);
    expect(first.every((vector) => vector.length === 1024)).toBe(true);
    expect(await embedder.embed(input)).toEqual(first);
    expect(first[0]).not.toEqual(first[1]);
    expect(run).not.toHaveBeenCalled();
    expect(() => selectEmbedder("deterministic", false, run)).toThrow("only in development and tests");
    expect(() => selectEmbedder("wrong", true, run)).toThrow("STEP18_EMBEDDER");
  });

  test("loads both company fixtures through shared when dedicated is absent, and rejects partial dedicated settings", () => {
    const values = {
      STEP18_SHARED_ORG_ID: "company-one", STEP18_ENTERPRISE_ORG_ID: "company-two",
      DATABASE_URL_DIRECT: "postgres://owner@127.0.0.1:5432/demo",
      DEV_DATABASE_TARGET: "postgres://127.0.0.1:5432/demo",
      ENTERPRISE_DATABASE_URL_DIRECT: undefined,
      DEV_ENTERPRISE_DATABASE_TARGET: undefined,
      LOCAL_ENTERPRISE_HYPERDRIVE_URL: undefined,
    };
    for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
    try {
      const routes = retrievalTargets("owner");
      expect(routes.map(({ orgId, tier }) => ({ orgId, tier }))).toEqual([
        { orgId: "company-one", tier: "shared" }, { orgId: "company-two", tier: "shared" },
      ]);
      expect(routes[0]?.connectionString).toBe(routes[1]?.connectionString);
      vi.stubEnv("DEV_ENTERPRISE_DATABASE_TARGET", values.DEV_DATABASE_TARGET);
      expect(() => retrievalTargets("owner")).toThrow("ENTERPRISE_DATABASE_URL_DIRECT");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("chooses the midpoint and rejects a paraphrase that exhausts the margin", () => {
    const base = [
      { id: "yes", company: "shared", answerable: true, topScore: 0.8, expectedScore: 0.8 },
      { id: "no", company: "shared", answerable: false, topScore: 0.4 },
    ];
    const { cutoff } = calibrate(base);
    expect(cutoff).toBeCloseTo(0.6);
    expect(score(base, cutoff).failures).toEqual([]);
    expect(() => calibrate(base, [{ ...base[1]!, id: "variant", variantOf: "no", topScore: 0.7 }])).toThrow();
    expect(configuredCutoff("")).toBeUndefined();
    expect(() => configuredCutoff("NaN")).toThrow();
  });
});
test("policy coverage accepts verbatim evidence and rejects fabricated or missing citations", async () => {
  const rule = {
    documentId: "sales-policy", title: "Sales policy", content: "Approved credit accounts pay in 30 days.",
    lineStart: 8, lineEnd: 8, revision: 1, similarity: 0.66,
  };
  const verify = workersAiPolicyEvidence(async () => ({
    response: { citations: [{ candidate: 1, quote: rule.content }] },
  }));
  await expect(verify("When does an approved credit account pay?", [rule])).resolves.toEqual([rule]);
  const returnRule = {
    ...rule,
    content: "Opened items cannot be returned unless they are defective.\nDefective items must be reported within seven days of delivery.",
  };
  const exception = workersAiPolicyEvidence(async () => ({
    response: { citations: [
      { candidate: 1, quote: "Opened items cannot be returned unless they are defective." },
      { candidate: 1, quote: "Defective items must be reported within seven days of delivery." },
    ] },
  }));
  await expect(exception("Can I return an opened defective item?", [returnRule])).resolves.toEqual([returnRule]);
  await expect(verify("Can I get a refund for an opened defective order?", [{
    ...rule, content: "Opened items cannot be returned unless they are defective.",
  }])).resolves.toEqual([]);
  const noCoverage = workersAiPolicyEvidence(async () => ({
    response: { citations: [] },
  }));
  await expect(noCoverage("Which exchange rate applies to approved credit?", [rule])).resolves.toEqual([]);
  const multipart = workersAiPolicyEvidence(async ({ messages }) => ({
    response: { citations: messages[1]?.content.includes("Which exchange rate") ? [] : [
      { candidate: 1, quote: rule.content },
    ] },
  }));
  await expect(multipart("When is an approved payment due, and Which exchange rate applies?", [rule])).resolves.toEqual([]);
  const fake = workersAiPolicyEvidence(async () => ({
    response: { citations: [{ candidate: 1, quote: "Apply a bank exchange rate." }] },
  }));
  await expect(fake("Which exchange rate applies to approved credit?", [rule])).resolves.toEqual([]);
});
