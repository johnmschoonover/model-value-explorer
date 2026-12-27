import { describe, expect, it } from 'vitest';
import type { BudgetInputs, ModelRecord } from './types';
import { buildRows, filterRows, sortRows } from './rows';

const inputs: BudgetInputs = {
  budget: 20,
  turns: 1_000,
  inputTokens: 30_000,
  cacheHitPct: 90,
  outputTokens: 2_000,
};

function model(overrides: Partial<ModelRecord> & { id: string }): ModelRecord {
  return {
    name: null,
    aa_index: 50,
    context_window: 128_000,
    modalities: ['text'],
    provider_pricing: {
      nous: { prompt: 1, completion: 5, input_cache_read: 0.1, input_cache_write: null },
      openrouter: { prompt: 2, completion: 8, input_cache_read: null, input_cache_write: null },
    },
    ...overrides,
  };
}

const alpha = model({ id: 'acme/alpha', name: 'Alpha' });
const beta = model({
  id: 'acme/beta',
  name: 'Beta',
  aa_index: 70,
  provider_pricing: {
    nous: { prompt: 0.5, completion: 2, input_cache_read: null, input_cache_write: null },
    openrouter: null,
  },
});

describe('buildRows', () => {
  it('single-provider mode: one row per scored model, nulls when not offered', () => {
    const rows = buildRows([alpha, beta], 'nous', inputs);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.model.id)).toEqual(['acme/alpha', 'acme/beta']);
    // beta has no cache-read price → fallback to prompt (0.5)
    const betaRow = rows.find((r) => r.model.id === 'acme/beta')!;
    expect(betaRow.cacheRead).toBe(0.5);
    expect(betaRow.turnCost).not.toBeNull();
  });

  it('single-provider mode: missing provider price yields null money cells', () => {
    const nousOnly = model({
      id: 'x/y',
      provider_pricing: { nous: null, openrouter: { prompt: 1, completion: 1, input_cache_read: null, input_cache_write: null } },
    });
    const rows = buildRows([nousOnly], 'nous', inputs);
    expect(rows).toHaveLength(1);
    expect(rows[0].turnCost).toBeNull();
    expect(rows[0].turnsPerBudget).toBeNull();
    expect(rows[0].pointsPerDollar).toBeNull();
  });

  it('all mode: one row per (model, provider) with a price', () => {
    const rows = buildRows([alpha, beta], 'all', inputs);
    // alpha has both providers → 2 rows; beta only nous → 1 row
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => `${r.model.id}:${r.provider}`)).toEqual([
      'acme/alpha:nous',
      'acme/alpha:openrouter',
      'acme/beta:nous',
    ]);
  });

  it('skips models without an aa_index', () => {
    const unscored = model({ id: 'x/unscored', aa_index: null });
    expect(buildRows([unscored], 'all', inputs)).toHaveLength(0);
  });
});

describe('buildRows — cheapest mode and totals', () => {
  it('one row per scored model, on its cheapest provider', () => {
    const rows = buildRows([alpha, beta], 'cheapest', inputs);
    expect(rows.map((r) => [r.model.id, r.provider])).toEqual([
      ['acme/alpha', 'nous'],
      ['acme/beta', 'nous'],
    ]);
  });

  it('totalCost is the turn cost times the turns, and null when there is no price', () => {
    const [row] = buildRows([alpha], 'nous', { ...inputs, turns: 250 });
    expect(row.totalCost).toBeCloseTo(row.turnCost! * 250, 10);
    const [none] = buildRows([beta], 'openrouter', inputs);
    expect(none.totalCost).toBeNull();
  });

  it('sorts by totalCost', () => {
    const rows = buildRows([alpha, beta], 'nous', inputs);
    const costs = sortRows(rows, 'totalCost', 'asc').map((r) => r.totalCost!);
    expect(costs[0]).toBeLessThan(costs[1]);
  });
});

describe('filterRows — capability floor', () => {
  const rows = buildRows([alpha, beta], 'all', inputs);

  it('floor 0 keeps everything', () => {
    expect(filterRows(rows, { search: '', floor: 0 })).toHaveLength(3);
  });

  it('floor above a model index drops that model', () => {
    const kept = filterRows(rows, { search: '', floor: 60 });
    // alpha (50) is dropped; beta (70) has only Nous pricing → 1 row
    expect(kept).toHaveLength(1);
    expect(kept.every((r) => r.model.aa_index === 70)).toBe(true);
  });

  it('floor equal to the index keeps the model (inclusive)', () => {
    expect(filterRows(rows, { search: '', floor: 70 })).toHaveLength(1);
    expect(filterRows(rows, { search: '', floor: 71 })).toHaveLength(0);
  });

  it('search matches id or display name, case-insensitively', () => {
    expect(filterRows(rows, { search: 'ALPHA', floor: 0 })).toHaveLength(2);
    expect(filterRows(rows, { search: 'acme/beta', floor: 0 })).toHaveLength(1);
    expect(filterRows(rows, { search: 'zzz', floor: 0 })).toHaveLength(0);
  });
});

describe('sortRows', () => {
  const rows = buildRows([alpha, beta], 'all', inputs);

  it('sorts numeric columns descending and ascending', () => {
    const desc = sortRows(rows, 'aaIndex', 'desc');
    expect(desc[0].model.id).toBe('acme/beta');
    const asc = sortRows(rows, 'aaIndex', 'asc');
    expect(asc[0].model.id).toBe('acme/alpha');
  });

  it('nulls sort last regardless of direction', () => {
    const withNull = model({
      id: 'x/noprice',
      provider_pricing: { nous: null, openrouter: null },
    });
    const rows2 = buildRows([alpha, withNull], 'nous', inputs);
    const desc = sortRows(rows2, 'turnCost', 'desc');
    expect(desc[desc.length - 1].model.id).toBe('x/noprice');
    const asc = sortRows(rows2, 'turnCost', 'asc');
    expect(asc[asc.length - 1].model.id).toBe('x/noprice');
  });

  it('sorts by name using the display name', () => {
    const named = sortRows(rows, 'name', 'asc');
    expect(named[0].model.id).toBe('acme/alpha');
  });

  it('does not mutate the input array', () => {
    const snapshot = rows.map((r) => r.key);
    sortRows(rows, 'priceIn', 'asc');
    expect(rows.map((r) => r.key)).toEqual(snapshot);
  });
});