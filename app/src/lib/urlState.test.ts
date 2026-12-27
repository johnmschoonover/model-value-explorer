import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STATE,
  MAX_PINS,
  parseState,
  replaceUrl,
  serializeState,
  type AppState,
} from './urlState';

describe('parseState', () => {
  it('empty query → defaults', () => {
    expect(parseState('')).toEqual(DEFAULT_STATE);
    expect(parseState('?')).toEqual(DEFAULT_STATE);
  });

  it('parses a full query', () => {
    const state = parseState(
      '?prov=all&chart=panels&pareto=0&budget=100&turns=2500&in=50000&cache=50&out=5000&floor=40&q=gpt&sort=turnCost&dir=asc&pin=a/b,c/d',
    );
    expect(state).toEqual({
      providerMode: 'all',
      chartMode: 'panels',
      showPareto: false,
      budget: 100,
      turns: 2_500,
      inputTokens: 50_000,
      cacheHitPct: 50,
      outputTokens: 5_000,
      floor: 40,
      search: 'gpt',
      sortKey: 'turnCost',
      sortDir: 'asc',
      pinned: ['a/b', 'c/d'],
    });
  });

  it('tolerates junk: invalid enums and numbers fall back to defaults', () => {
    const state = parseState('?prov=nope&chart=weird&budget=abc&cache=150&floor=-5&sort=bogus&dir=sideways');
    expect(state.providerMode).toBe(DEFAULT_STATE.providerMode);
    expect(state.chartMode).toBe(DEFAULT_STATE.chartMode);
    expect(state.budget).toBe(DEFAULT_STATE.budget);
    expect(state.cacheHitPct).toBe(DEFAULT_STATE.cacheHitPct);
    expect(state.floor).toBe(DEFAULT_STATE.floor);
    expect(state.sortKey).toBe(DEFAULT_STATE.sortKey);
    expect(state.sortDir).toBe(DEFAULT_STATE.sortDir);
  });

  it('turns: at least 1, otherwise the default', () => {
    expect(parseState('?turns=0').turns).toBe(DEFAULT_STATE.turns);
    expect(parseState('?turns=abc').turns).toBe(DEFAULT_STATE.turns);
    expect(parseState('').turns).toBe(1_000);
  });

  it('pins: dedupes, trims, caps at MAX_PINS', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'a', ' f '].join(',');
    const state = parseState(`?pin=${encodeURIComponent(ids)}`);
    expect(state.pinned).toHaveLength(MAX_PINS);
    expect(state.pinned).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('URL state round-trip', () => {
  const states: AppState[] = [
    DEFAULT_STATE,
    {
      ...DEFAULT_STATE,
      providerMode: 'all',
      chartMode: 'panels',
      showPareto: false,
      budget: 12.5,
      turns: 40,
      inputTokens: 123_456,
      cacheHitPct: 33,
      outputTokens: 7_777,
      floor: 62,
      search: 'gpt-5.5 pro (reasoning)',
      sortKey: 'turnsPerBudget',
      sortDir: 'asc',
      pinned: ['openai/gpt-5.5', 'anthropic/claude-x', 'a/b', 'c/d'],
    },
    { ...DEFAULT_STATE, pinned: ['only/one'] },
  ];

  states.forEach((state, i) => {
    it(`state #${i} survives serialize → parse`, () => {
      expect(parseState(serializeState(state))).toEqual(state);
    });
  });

  it('round-trips through a real URL', () => {
    const state = states[1];
    const url = new URL(`https://example.test/?${serializeState(state)}`);
    expect(parseState(url.search)).toEqual(state);
  });
});

describe('replaceUrl', () => {
  it('writes the query string into the location without navigating', () => {
    window.history.replaceState(null, '', '/');
    replaceUrl({ ...DEFAULT_STATE, providerMode: 'all', pinned: ['x/y'] });
    const params = new URLSearchParams(window.location.search);
    expect(params.get('prov')).toBe('all');
    expect(params.get('pin')).toBe('x/y');
    expect(window.location.pathname).toBe('/');
  });
});