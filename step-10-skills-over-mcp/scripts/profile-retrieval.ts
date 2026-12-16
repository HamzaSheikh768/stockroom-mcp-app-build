import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { policyCandidates, productCandidates } from "../src/retrieval.ts";
import { retrievalTargets, terminalEmbedder } from "./retrieval-targets.ts";

type Sample = { ai: number; postgres: number; total: number; error: boolean };

function stats(samples: Sample[]) {
  const successful = samples.filter((sample) => !sample.error);
  const p95 = (key: "ai" | "postgres" | "total") => {
    const values = successful.map((sample) => sample[key]).sort((a, b) => a - b);
    return values.length ? Math.round(values[Math.ceil(values.length * 0.95) - 1]!) : null;
  };
  return { samples: samples.length, errors: samples.length - successful.length,
    p95Ms: { ai: p95("ai"), postgres: p95("postgres"), total: p95("total") } };
}

try {
  const { values } = parseArgs({ options: { kind: { type: "string", default: "policy" },
    concurrency: { type: "string", default: "5" } } });
  const kind = z.enum(["policy", "product"]).parse(values.kind);
  const concurrency = z.coerce.number().int().min(1).max(10).parse(values.concurrency);
  const embedder = terminalEmbedder();
  const lookup = kind === "policy" ? policyCandidates : productCandidates;
  const inputs = kind === "policy" ? [
    "Can I give a first-time buyer 15% off?",
    "When are approved credit payments due?",
    "What is the shelf life of a gift card?",
  ] : ["Tape to seal cartons", "A padded mailing bag", "An office chair"];
  for (const route of retrievalTargets("connector")) {
    async function sample(query: string): Promise<Sample> {
      const start = performance.now();
      try {
        const [vector] = await embedder.embed([query]);
        const beforeSql = performance.now();
        const result = await lookup(route, vector!, embedder.id);
        const end = performance.now();
        return { ai: beforeSql - start, postgres: end - beforeSql, total: end - start, error: result.stale };
      } catch {
        return { ai: 0, postgres: 0, total: 0, error: true };
      }
    }
    const initial = stats([await sample(inputs[0]!)]);
    if (initial.errors) throw new Error("Initial sample failed; fix AI and database connectivity before benchmarking.");
    const warm = [];
    for (let batch = 0; batch < 3; batch++) {
      const samples: Sample[] = [];
      for (let offset = 0; offset < 100; offset += concurrency) {
        const group = inputsForGroup(offset, concurrency, inputs);
        samples.push(...await Promise.all(group.map(sample)));
      }
      warm.push(stats(samples));
    }
    const withinBudget = warm.every(({ p95Ms, errors }) => !errors && p95Ms.total !== null && p95Ms.total <= 2_500);
    console.info(JSON.stringify({ route: route.company, kind, concurrency, initial, warm, withinBudget }, null, 2));
    if (!withinBudget) process.exitCode = 1;
  }
} catch {
  console.error("Profiling stopped. Check the guarded Step 10 connections and Workers AI configuration.");
  process.exitCode = 1;
}

function inputsForGroup(offset: number, concurrency: number, inputs: string[]) {
  return Array.from({ length: Math.min(concurrency, 100 - offset) },
    (_, index) => inputs[(offset + index) % inputs.length]!);
}

