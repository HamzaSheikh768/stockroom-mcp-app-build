export function productKeywordPredicate(parameter: number): string {
  const value = `$${parameter}`;
  return `(p.product_id ILIKE ${value} OR p.name ILIKE ${value} OR category.name ILIKE ${value})`;
}

