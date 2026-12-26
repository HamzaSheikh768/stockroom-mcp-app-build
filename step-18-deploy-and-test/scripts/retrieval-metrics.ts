export type Observation = {
  id: string;
  company: string;
  answerable: boolean;
  topScore: number;
  expectedScore?: number;
  variantOf?: string;
};

export function passes(item: Observation, cutoff: number) {
  return item.answerable ? (item.expectedScore ?? -Infinity) >= cutoff : item.topScore < cutoff;
}

export function calibrate(base: Observation[], variants: Observation[] = []) {
  const negatives = base.filter((item) => !item.answerable);
  const supported = base.filter((item) => item.answerable);
  if (!negatives.length || !supported.length || supported.some((item) => item.expectedScore === undefined)) {
    throw new Error("Calibration needs negatives and every expected result must appear in its ranking window.");
  }
  const lower = Math.max(-1, ...negatives.map((item) => item.topScore));
  const upper = Math.min(...supported.map((item) => item.expectedScore!));
  const cutoff = (lower + upper) / 2;
  if (!(lower < cutoff && cutoff <= upper)) throw new Error("No passing similarity interval. Repair retrieval before choosing a cutoff.");
  let negativeMovement = 0;
  let positiveMovement = 0;
  for (const variant of variants) {
    const original = base.find((item) => item.id === variant.variantOf);
    if (!original || original.answerable !== variant.answerable || original.company !== variant.company || !passes(variant, cutoff)) {
      throw new Error(`Paraphrase did not validate its calibration case: ${variant.id}.`);
    }
    if (variant.answerable) positiveMovement = Math.max(positiveMovement, original.expectedScore! - variant.expectedScore!);
    else negativeMovement = Math.max(negativeMovement, Math.max(-1, variant.topScore) - Math.max(-1, original.topScore));
  }
  if (cutoff - lower <= negativeMovement || upper - cutoff <= positiveMovement) {
    throw new Error("Observed paraphrase movement exceeds the available margin.");
  }
  const byCompany = Object.fromEntries([...new Set(base.map((item) => item.company))].map((company) => {
    const negative = Math.max(-1, ...negatives.filter((item) => item.company === company).map((item) => item.topScore));
    const positive = Math.min(...supported.filter((item) => item.company === company).map((item) => item.expectedScore!));
    return [company, { lower: negative, upper: positive, negativeMargin: cutoff - negative, positiveMargin: positive - cutoff }];
  }));
  return { cutoff, lower, upper, negativeMovement, positiveMovement, byCompany };
}

export function score(items: Observation[], cutoff: number) {
  const answerable = items.filter((item) => item.answerable);
  const negatives = items.filter((item) => !item.answerable);
  return {
    covered: answerable.filter((item) => passes(item, cutoff)).length,
    answerable: answerable.length,
    abstained: negatives.filter((item) => passes(item, cutoff)).length,
    negatives: negatives.length,
    failures: items.filter((item) => !passes(item, cutoff)).map(({ id }) => id),
  };
}

export function printPolicyScore(label: string, items: Observation[], cutoff: number) {
  const result = score(items, cutoff);
  console.info(`${label}: found in top three ${result.covered}/${result.answerable}; correct abstentions ${result.abstained}/${result.negatives}`);
  if (result.failures.length) console.info(`Missed cases: ${result.failures.join(", ")}`);
  return result;
}

