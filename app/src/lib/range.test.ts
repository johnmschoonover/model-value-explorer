import { describe, expect, it } from 'vitest';
import { models } from './data';
import { cheapestProvider, priceModels } from './range';
import type { BudgetInputs, ModelRecord, ProviderKey } from './types';

/** 1,000 output tokens a turn, no input: $1 per 1M output costs $0.001 a turn, $1 per 1,000 turns. */
const inputs: BudgetInputs = { budget: 10, turns: 1_000, inputTokens: 0, cacheHitPct: 0, outputTokens: 1_000 };

function model(id: string, score: number | null, out: Partial<Record<ProviderKey, number>>): ModelRecord {
  const provider_pricing = Object.fromEntries(
    Object.entries(out).map(([p, completion]) => [
      p,
      { prompt: 1, completion, input_cache_read: null, input_cache_write: null },
    ]),
  );
  return { id, name: id, aa_index: score, context_window: 1_000, modalities: ['text'], provider_pricing };
}

describe('cheapestProvider', () => {
  it('picks the lowest turn cost', () => {
    expect(cheapestProvider(model('a', 50, { nous: 3, openrouter: 2, google: 4 }), inputs)).toBe('openrouter');
  });

  it('a tie goes to the first provider in PROVIDERS order, whatever the data order', () => {
    expect(cheapestProvider(model('a', 50, { google: 2, openrouter: 2, nous: 2 }), inputs)).toBe('nous');
    expect(cheapestProvider(model('a', 50, { google: 2, openrouter: 2 }), inputs)).toBe('openrouter');
  });

  it('is null when nobody sells it', () => {
    expect(cheapestProvider(model('a', 50, {}), inputs)).toBeNull();
    expect(cheapestProvider({ ...model('a', 50, {}), provider_pricing: null }, inputs)).toBeNull();
  });

  it('a missing cache price means the input price, not free', () => {
    const m = model('a', 50, { nous: 1, openrouter: 1 });
    m.provider_pricing!.openrouter!.input_cache_read = 0.1;
    expect(cheapestProvider(m, { ...inputs, inputTokens: 1_000, cacheHitPct: 100 })).toBe('openrouter');
  });
});

describe('priceModels', () => {
  const cheap = model('cheap', 40, { nous: 2 });
  const best = model('best', 60, { nous: 8 });
  const beaten = model('beaten', 50, { nous: 9 });
  const pricey = model('pricey', 70, { nous: 30 });
  const all = [cheap, best, beaten, pricey];
  const by = (id: string, list = priceModels(all, 'cheapest', inputs, 0)) => list.find((p) => p.model.id === id)!;

  it('gives the cost per turn and in total', () => {
    expect(by('best').perTurn).toBeCloseTo(0.008, 10);
    expect(by('best').total).toBeCloseTo(8, 10);
    expect(by('best').provider).toBe('nous');
  });

  it('marks models outside the limits and never removes them', () => {
    const list = priceModels(all, 'cheapest', inputs, 45);
    expect(list.map((p) => [p.model.id, p.inRange])).toEqual([
      ['cheap', false],
      ['best', true],
      ['beaten', true],
      ['pricey', false],
    ]);
  });

  it('both limits are inclusive, allowing for rounding', () => {
    expect(by('best', priceModels(all, 'cheapest', { ...inputs, budget: 8 }, 60)).inRange).toBe(true);
    // In floating point this total comes out a hair above 9.
    const nine = model('nine', 60, { nous: 9 });
    expect(priceModels([nine], 'cheapest', { ...inputs, budget: 9 }, 60)[0].inRange).toBe(true);
  });

  it('the frontier uses in-range models only', () => {
    const line = priceModels(all, 'cheapest', inputs, 45).filter((p) => p.onFrontier);
    expect(line.map((p) => p.model.id)).toEqual(['best']);
    const wide = priceModels(all, 'cheapest', { ...inputs, budget: 100 }, 0).filter((p) => p.onFrontier);
    expect(wide.map((p) => p.model.id)).toEqual(['cheap', 'best', 'pricey']);
  });

  it('single-provider mode leaves out models that provider does not sell', () => {
    const other = model('other', 55, { openrouter: 1 });
    expect(priceModels([cheap, other], 'nous', inputs, 0).map((p) => p.model.id)).toEqual(['cheap']);
  });

  it('leaves out unscored models and costs a log axis cannot show', () => {
    expect(priceModels([model('unscored', null, { nous: 1 })], 'cheapest', inputs, 0)).toEqual([]);
    expect(priceModels([model('free', 50, { nous: 0 })], 'cheapest', inputs, 0)).toEqual([]);
  });

  it('prices every scored model in the real data', () => {
    const scored = models.filter((m) => m.aa_index !== null).length;
    const real = priceModels(models, 'cheapest', { budget: 40, turns: 1_000, inputTokens: 30_000, cacheHitPct: 80, outputTokens: 2_000 }, 45);
    expect(real).toHaveLength(scored);
    expect(real.some((p) => p.inRange)).toBe(true);
    expect(real.filter((p) => p.onFrontier).every((p) => p.inRange)).toBe(true);
  });
});
