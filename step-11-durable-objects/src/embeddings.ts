import { z } from "zod";

export const modelId = "@cf/baai/bge-m3";
export const vectorDimensions = 1024;
export const testModelId = "step-11-test-lexicon-v1";
const responseSchema = z.object({ data: z.array(z.unknown()) });
const numericVector = z.array(z.number());
const backendSchema = z.enum(["workers-ai", "deterministic"]);

export class EmbeddingError extends Error {}

export type Embedder = {
  id: string;
  embed(text: readonly string[]): Promise<number[][]>;
};

export function embeddingVector(numbers: readonly number[]): number[] {
  if (numbers.length !== vectorDimensions || numbers.some((value) => !Number.isFinite(value))
      || !numbers.some((value) => value !== 0)) {
    throw new EmbeddingError("An embedding must have 1,024 finite values and nonzero length.");
  }
  // pgvector stores single-precision floats.
  const vector = numbers.map(Math.fround);
  if (vector.some((value) => !Number.isFinite(value)) || !vector.some((value) => value !== 0)) {
    throw new EmbeddingError("The embedding cannot be represented in pgvector.");
  }
  return vector;
}

export function vectorLiteral(vector: readonly number[]): string {
  return JSON.stringify(embeddingVector(vector));
}

export function workersAiEmbedder(run: (text: string[]) => Promise<unknown>): Embedder {
  return {
    id: modelId,
    async embed(text) {
      const vectors: number[][] = [];
      for (let index = 0; index < text.length; index += 16) {
        const batch = text.slice(index, index + 16);
        const response = responseSchema.safeParse(await run(batch));
        if (!response.success || response.data.data.length !== batch.length) {
          throw new EmbeddingError("Workers AI embedding result count did not match the input batch.");
        }
        for (const raw of response.data.data) {
          const parsed = numericVector.safeParse(raw);
          if (!parsed.success) throw new EmbeddingError("An embedding must have 1,024 finite numeric values.");
          vectors.push(embeddingVector(parsed.data));
        }
      }
      return vectors;
    },
  };
}

export function embeddingBackend(setting: string | undefined, allowDeterministic: boolean) {
  const parsed = backendSchema.safeParse(setting ?? "workers-ai");
  if (!parsed.success) throw new EmbeddingError("STEP11_EMBEDDER must be workers-ai or deterministic.");
  if (parsed.data === "deterministic" && !allowDeterministic) {
    throw new EmbeddingError("The deterministic embedder is available only in development and tests.");
  }
  return parsed.data;
}

// Fixed coordinates for synthetic fixtures. This exercises retrieval without measuring model quality.
const fixtureConcepts = [
  /first-time|new customers|introductory/i,
  /larger discount|bigger discount|above-limit/i,
  /opened items?|defective|damaged (?:in|during)/i,
  /unopened|sealed goods/i,
  /approved credit|net [36]0/i,
  /proof of purchase|original invoice|original order number/i,
  /paid before dispatch|collect payment/i,
  /cancel/i,
  /packing tape|seal.*carton/i,
  /padded mailer|lightweight padded|padded envelope/i,
  /shelf label|price on a retail shelf/i,
];

export function selectEmbedder(
  setting: string | undefined, allowDeterministic: boolean, run: (text: string[]) => Promise<unknown>,
): Embedder {
  if (embeddingBackend(setting, allowDeterministic) === "workers-ai") return workersAiEmbedder(run);
  return {
    id: testModelId,
    async embed(text) {
      return text.map((input) => {
        const vector = new Array<number>(vectorDimensions).fill(0);
        fixtureConcepts.forEach((pattern, index) => {
          if (pattern.test(input)) vector[index] = 1;
        });
        if (!vector.some((value) => value !== 0)) vector[vectorDimensions - 1] = 1;
        return vector;
      });
    },
  };
}

