import { describe, expect, it } from 'vitest';
import { pointsPerDollar, resolveCacheReadPrice, totalCost, turnCost, turnsPerBudget } from './calc';
import type { BudgetInputs, ProviderPrice } from './types';

const baseInputs: BudgetInputs = {
  budget: 20,
  turns: 1_000,
  inputTokens: 30_000,
  cacheHitPct: 90,
  outputTokens: 2_000,
};

const price: ProviderPrice = {
  prompt: 1,
  completion: 5,
  input_cache_read: 0.1,
  input_cache_write: null,
};

describe('turnCost', () => {
  it('cache-hit 0%: all input tokens at full input price', () => {
    const cost = turnCost(price, { ...baseInputs, cacheHitPct: 0 });
    // 30k/1M × $1 + 2k/1M × $5 = 0.03 + 0.01
    expect(cost).toBeCloseTo(0.04, 10);
  });

  it('cache-hit 100%: all input tokens at cache-read price', () => {
    const cost = turnCost(price, { ...baseInputs, cacheHitPct: 100 });
    // 30k/1M × $0.1 + 2k/1M × $5 = 0.003 + 0.01
    expect(cost).toBeCloseTo(0.013, 10);
  });

  it('cache-hit 90% mixes cache-read and input price', () => {
    const cost = turnCost(price, baseInputs)!;
    // 0.9 × 0.03 × 0.1 + 0.1 × 0.03 × 1 + 0.01 = 0.0027 + 0.003 + 0.01
    expect(cost).toBeCloseTo(0.0157, 10);
  });

  it('falls back to input price when the provider has no cache-read price', () => {
    const noCacheRead: ProviderPrice = { ...price, input_cache_read: null };
    const fallback = turnCost(noCacheRead, baseInputs)!;
    const explicit = turnCost({ ...price, input_cache_read: price.prompt }, baseInputs)!;
    expect(fallback).toBeCloseTo(explicit, 10);
    // 0.9×0.03×1 + 0.1×0.03×1 + 0.01 = 0.04
    expect(fallback).toBeCloseTo(0.04, 10);
  });

  it('returns null when the price is missing or incomplete', () => {
    expect(turnCost(null, baseInputs)).toBeNull();
    expect(turnCost(undefined, baseInputs)).toBeNull();
    expect(turnCost({ ...price, prompt: null }, baseInputs)).toBeNull();
    expect(turnCost({ ...price, completion: null }, baseInputs)).toBeNull();
  });

  it('clamps cache-hit percentage into [0, 100]', () => {
    expect(turnCost(price, { ...baseInputs, cacheHitPct: -20 })!).toBeCloseTo(
      turnCost(price, { ...baseInputs, cacheHitPct: 0 })!,
      10,
    );
    expect(turnCost(price, { ...baseInputs, cacheHitPct: 140 })!).toBeCloseTo(
      turnCost(price, { ...baseInputs, cacheHitPct: 100 })!,
      10,
    );
  });
});

describe('resolveCacheReadPrice', () => {
  it('prefers the explicit cache-read price', () => {
    expect(resolveCacheReadPrice(price)).toBe(0.1);
  });

  it('falls back to the prompt price when cache-read is null', () => {
    expect(resolveCacheReadPrice({ ...price, input_cache_read: null })).toBe(1);
  });

  it('returns null for missing prices', () => {
    expect(resolveCacheReadPrice(null)).toBeNull();
    expect(resolveCacheReadPrice({ ...price, prompt: null, input_cache_read: null })).toBeNull();
  });
});

describe('turnsPerBudget / pointsPerDollar', () => {
  it('turns_per_budget = budget / turn_cost', () => {
    expect(turnsPerBudget(20, 0.04)).toBe(500);
  });

  it('points_per_dollar = aa_index / turn_cost', () => {
    expect(pointsPerDollar(50, 0.04)).toBe(1250);
  });

  it('guards against null and non-positive cost', () => {
    expect(turnsPerBudget(20, null)).toBeNull();
    expect(turnsPerBudget(20, 0)).toBeNull();
    expect(pointsPerDollar(null, 0.04)).toBeNull();
    expect(pointsPerDollar(50, 0)).toBeNull();
  });
});
describe('totalCost', () => {
  it('multiplies the turn cost by the number of turns', () => {
    const inputs = { ...baseInputs, cacheHitPct: 80 };
    const helium: ProviderPrice = { prompt: 1.5, completion: 7.5, input_cache_read: 0.075, input_cache_write: null };
    expect(totalCost(turnCost(helium, inputs), 1_000)).toBeCloseTo(25.8, 6);
  });

  it('stays null when the turn cost is unknown: absent is never zero', () => {
    expect(totalCost(null, 1_000)).toBeNull();
  });

  it('treats negative turns as zero turns', () => {
    expect(totalCost(0.5, -3)).toBe(0);
  });
});
