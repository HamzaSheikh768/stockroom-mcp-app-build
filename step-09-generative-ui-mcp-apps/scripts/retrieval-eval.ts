import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { URL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { configuredCutoff, policyCandidates, productCandidates } from "../src/retrieval.ts";
import { retrievalTargets, terminalEmbedder, terminalPolicyEvidence } from "./retrieval-targets.ts";
import { calibrate, printPolicyScore, score, type Observation } from "./retrieval-metrics.ts";
import { evalCaseFields, observePolicyCases, readFixedPolicyCases, readPolicyCases } from "./policy-eval-cases.ts";
import { compareProductCodes } from "./product-code-eval.ts";

const productCase = z.object({ ...evalCaseFields, expected: z.string().min(1) });

async function main() {
  const { values } = parseArgs({ options: {
    kind: { type: "string", default: "policy" },
    holdout: { type: "string" },
    cutoff: { type: "string" },
    "extra-calibration": { type: "string" },
    ci: { type: "boolean" },
    "product-codes": { type: "boolean" },
  } });
  if (values.ci) {
    const run = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--config", "vitest.retrieval-db.config.ts"], {
      stdio: "inherit", env: { ...process.env, STEP09_EMBEDDER: "deterministic" },
    });
    if (run.error) throw run.error;
    process.exitCode = run.status ?? 1;
    return;
  }
  for (const file of [".env.migrate", ".env.hyperdrive", ".env.embeddings"]) {
    try { process.loadEnvFile(file); } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    }
  }
  const kind = z.enum(["policy", "product"]).parse(values.kind);
  const targets = retrievalTargets("connector");
  const embedder = terminalEmbedder();
  if (values["product-codes"]) {
    console.info(JSON.stringify(await compareProductCodes(targets[0]!, embedder), null, 2));
    return;
  }
  const cutoff = configuredCutoff(values.cutoff ?? "");
  if (values.cutoff !== undefined && cutoff === undefined) throw new Error("Provide a valid similarity cutoff.");
  if (values.holdout && cutoff === undefined) throw new Error("Freeze calibration and provide --cutoff for holdout scoring.");
  if (values.holdout && values["extra-calibration"]) throw new Error("A holdout cannot be used with calibration inputs.");
  const lookup = (company: "shared" | "enterprise", vector: number[]) =>
    policyCandidates(targets.find((target) => target.company === company)!, vector, embedder.id);
  const verifyPolicy = kind === "policy" ? terminalPolicyEvidence() : undefined;

  async function observe(file: string | URL): Promise<Observation[]> {
    if (kind === "policy") return observePolicyCases(await readPolicyCases(file), embedder, lookup, verifyPolicy);
    const raw = JSON.parse(await readFile(file, "utf8")) as unknown;
    const cases = z.array(productCase).parse(raw);
    if (!cases.length || new Set(cases.map(({ id }) => id)).size !== cases.length) throw new Error("Expected distinct eval IDs.");
    const vectors = await embedder.embed(cases.map(({ query }) => query));
    const observations: Observation[] = [];
    for (const [index, item] of cases.entries()) {
      const route = targets.find(({ company }) => company === item.company)!;
      const vector = vectors[index]!;
      const observation = { id: item.id, company: item.company, answerable: item.expected !== "abstain", variantOf: item.variantOf };
      const result = await productCandidates(route, vector, embedder.id);
      if (result.stale) throw new Error("Re-embed the Step 08 catalog first.");
      observations.push({ ...observation, topScore: result.rows[0]?.similarity ?? -1,
        expectedScore: result.rows.find((row) => row.productId === item.expected)?.similarity });
    }
    return observations;
  }

  if (values.holdout) {
    const observations = await observe(values.holdout);
    if (observations.length !== 12 || ["shared", "enterprise"].some((company) =>
      ![true, false].every((answerable) => observations.some((item) => item.company === company && item.answerable === answerable)))) {
      throw new Error("A holdout needs 12 cases covering both companies and both outcomes.");
    }
    const result = score(observations, cutoff!);
    console.info(JSON.stringify({ kind, cutoff, holdout: result }, null, 2));
    if (result.failures.length) process.exitCode = 1;
    return;
  }

  const fixed = kind === "policy" ? await observePolicyCases(await readFixedPolicyCases(), embedder, lookup, verifyPolicy) : undefined;
  if (fixed && cutoff !== undefined) {
    if (values["extra-calibration"]) throw new Error("Provide either a fixed cutoff or extra calibration cases.");
    const regression = printPolicyScore(`Fixed set at cutoff ${cutoff}`, fixed, cutoff);
    const coverage = await observe(new URL("../evals/policy-coverage.json", import.meta.url));
    if (printPolicyScore("Additional policy coverage checks", coverage, cutoff).failures.length || regression.failures.length) {
      process.exitCode = 1;
    }
    return;
  }
  if (fixed) {
    try {
      const demo = calibrate(fixed);
      printPolicyScore(`Fixed set at demonstration cutoff ${demo.cutoff}`, fixed, demo.cutoff);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      console.info(`Fixed set calibration: ${error.message}`);
      printPolicyScore("Fixed set at preview cutoff 0.5", fixed, 0.5);
    }
  }

  const base = await observe(new URL(`../evals/${kind}-calibration.json`, import.meta.url));
  if (values["extra-calibration"]) base.push(...await observe(values["extra-calibration"]));
  const variants = kind === "policy" ? await observe(new URL("../evals/policy-paraphrases.json", import.meta.url)) : [];
  const result = calibrate(base, variants);
  console.info(JSON.stringify({ kind, ...result, development: score(base, result.cutoff),
    paraphrases: score(variants, result.cutoff) }, null, 2));
  if (fixed) {
    const regression = printPolicyScore("Fixed set at release candidate cutoff", fixed, result.cutoff);
    const coverage = await observe(new URL("../evals/policy-coverage.json", import.meta.url));
    if (printPolicyScore("Additional policy coverage checks", coverage, result.cutoff).failures.length || regression.failures.length) {
      process.exitCode = 1;
    }
  }
}

try {
  await main();
} catch (error) {
  // Database errors can carry connection details. Only print errors from our eval logic.
  const message = error instanceof Error && /^(Calibration |No passing|Paraphrase |Observed |Re-embed|A holdout |Freeze |Expected distinct|Provide )/.test(error.message)
    ? error.message : "Evaluation stopped. Check Step 08 database guards, credentials, fixture format, and connectivity.";
  console.error(message);
  process.exitCode = 1;
}

