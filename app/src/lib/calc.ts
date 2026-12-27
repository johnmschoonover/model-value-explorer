import type { BudgetInputs, ProviderPrice } from './types';

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Cache-read price with fallback: when the provider has no explicit
 * cache-read price (e.g. Nous gpt-5.5-pro), fall back to the input price.
 */
export function resolveCacheReadPrice(price: ProviderPrice | null | undefined): number | null {
  if (!price) return null;
  if (typeof price.input_cache_read === 'number') return price.input_cache_read;
  return typeof price.prompt === 'number' ? price.prompt : null;
}

/**
 * Cost of one turn in USD:
 *   cacheHit% × inputTokens/1e6 × cacheReadPrice
 * + (1 − cacheHit%) × inputTokens/1e6 × inputPrice
 * + outputTokens/1e6 × outputPrice
 * Returns null when the model has no usable price for the provider.
 */
export function turnCost(price: ProviderPrice | null | undefined, inputs: BudgetInputs): number | null {
  if (!price || typeof price.prompt !== 'number' || typeof price.completion !== 'number') {
    return null;
  }
  const cacheHit = clamp(inputs.cacheHitPct, 0, 100) / 100;
  const cacheRead = resolveCacheReadPrice(price) ?? price.prompt;
  const inMtok = Math.max(0, inputs.inputTokens) / 1e6;
  const outMtok = Math.max(0, inputs.outputTokens) / 1e6;
  return (
    cacheHit * inMtok * cacheRead +
    (1 - cacheHit) * inMtok * price.prompt +
    outMtok * price.completion
  );
}

/** turns_per_budget = budget / turn_cost. Null when cost is missing or non-positive. */
export function turnsPerBudget(budget: number, cost: number | null): number | null {
  if (cost === null || !(cost > 0)) return null;
  return Math.max(0, budget) / cost;
}

/** points_per_dollar = aa_index / turn_cost. */
export function pointsPerDollar(aaIndex: number | null, cost: number | null): number | null {
  if (aaIndex === null || cost === null || !(cost > 0)) return null;
  return aaIndex / cost;
}

/** Total cost of `turns` turns. A missing cost stays null; negative turns count as 0. */
export function totalCost(cost: number | null, turns: number): number | null {
  if (cost === null) return null;
  return cost * Math.max(0, turns);
}