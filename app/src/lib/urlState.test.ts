import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STATE,
  MAX_EXTRA,
  MAX_PINS,
  createUrlWriter,
  parseState,
  replaceUrl,
  serializeState,
  type AppState,
} from './urlState';

describe('parseState', () => {
  it('empty query → defaults', () => {
    expect(parseState('')).toEqual(DEFAULT_STATE);
    expect(parseState('?')).toEqual(DEFAULT_STATE);
    expect(parseState('')).toMatchObject({
      providerMode: 'cheapest',
      budget: 40,
      turns: 1_000,
      inputTokens: 30_000,
      cacheHitPct: 80,
      outputTokens: 2_000,
      floor: 45,
    });
  });

  it('parses a full query, mapping the old All provider to Cheapest', () => {
    const state = parseState(
      '?prov=all&chart=panels&pareto=0&budget=100&turns=2500&in=50000&cache=50&out=5000&floor=40&q=gpt&sort=turnCost&dir=asc&pin=a/b,c/d',
    );
    expect(state).toEqual({
      providerMode: 'cheapest',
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
      selected: null,
      jobs: { main: null, fast: null, fallback: null },
      extra: [],
    });
  });

  it('tolerates junk: invalid enums and numbers fall back to defaults', () => {
    const state = parseState('?prov=nope&chart=weird&budget=abc&cache=150&floor=-5&sort=bogus&dir=sideways');
    expect(state.providerMode).toBe(DEFAULT_STATE.providerMode);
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
      providerMode: 'openrouter',
      budget: 12.5,
      turns: 40,
      inputTokens: 123_456,
      cacheHitPct: 33,
      outputTokens: 7_777,
      floor: 62,
      search: 'gpt-5.5 pro (reasoning)',
      sortKey: 'totalCost',
      sortDir: 'asc',
      pinned: ['openai/gpt-5.5', 'anthropic/claude-x', 'a/b', 'c/d'],
    },
    { ...DEFAULT_STATE, pinned: ['only/one'] },
    {
      ...DEFAULT_STATE,
      providerMode: 'cheapest',
      selected: 'google/gemini-helium',
      jobs: {
        main: { modelId: 'google/gemini-helium', route: 'google' },
        fast: { modelId: 'deepseek/deepseek-v4.1-flash-1214:batch', route: 'openrouter' },
        fallback: { modelId: 'qwen/qwen4-max', route: 'custom' },
      },
      extra: [
        { modelId: 'a/b', route: 'nous' },
        { modelId: 'c/d:tee', route: 'custom' },
      ],
    },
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
    replaceUrl({ ...DEFAULT_STATE, providerMode: 'google', pinned: ['x/y'] });
    const params = new URLSearchParams(window.location.search);
    expect(params.get('prov')).toBe('google');
    expect(params.get('pin')).toBe('x/y');
    expect(window.location.pathname).toBe('/');
  });
});
describe('jobs and selection in the link', () => {
  it('writes readable keys and omits empty ones', () => {
    const empty = new URLSearchParams(serializeState(DEFAULT_STATE));
    for (const key of ['sel', 'main', 'fast', 'fallback', 'extra']) expect(empty.has(key)).toBe(false);
    const p = new URLSearchParams(
      serializeState({
        ...DEFAULT_STATE,
        selected: 'a/b',
        jobs: { ...DEFAULT_STATE.jobs, main: { modelId: 'a/b:tee', route: 'nous' } },
      }),
    );
    expect(p.get('sel')).toBe('a/b');
    expect(p.get('main')).toBe('nous:a/b:tee');
  });

  it.each(['', 'a/b', 'bogus:a/b', 'nous:', ':a/b'])('ignores a bad job value %j', (raw) => {
    expect(parseState(`?main=${encodeURIComponent(raw)}`).jobs.main).toBeNull();
  });

  it('extra: drops bad and repeated entries and stops at MAX_EXTRA', () => {
    expect(parseState('?extra=nous:a/b,junk,nous:a/b,custom:a/b').extra).toEqual([
      { modelId: 'a/b', route: 'nous' },
      { modelId: 'a/b', route: 'custom' },
    ]);
    const many = Array.from({ length: MAX_EXTRA + 5 }, (_, i) => `nous:m/${i}`).join(',');
    expect(parseState(`?extra=${many}`).extra).toHaveLength(MAX_EXTRA);
  });
});

describe('createUrlWriter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', '/');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const budgetInUrl = () => new URLSearchParams(window.location.search).get('budget');

  it('a fast drag writes the URL at most once per 200 ms, ending on the last state', () => {
    const spy = vi.spyOn(window.history, 'replaceState');
    const writer = createUrlWriter();
    for (let i = 1; i <= 100; i++) {
      writer.schedule({ ...DEFAULT_STATE, budget: i });
      vi.advanceTimersByTime(10);
    }
    vi.advanceTimersByTime(200);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(6);
    expect(budgetInUrl()).toBe('100');
  });

  it('flush writes the waiting state at once, and only once', () => {
    const writer = createUrlWriter();
    writer.schedule({ ...DEFAULT_STATE, budget: 77 });
    expect(budgetInUrl()).toBeNull();
    writer.flush();
    expect(budgetInUrl()).toBe('77');
    const spy = vi.spyOn(window.history, 'replaceState');
    writer.flush();
    vi.advanceTimersByTime(1_000);
    expect(spy).not.toHaveBeenCalled();
  });
});

it('fractional turns and tokens in a link fall back to the defaults', () => {
  const state = parseState('?turns=1.5&in=10.5&out=0.5&cache=80.5');
  expect(state).toMatchObject({
    turns: DEFAULT_STATE.turns,
    inputTokens: DEFAULT_STATE.inputTokens,
    outputTokens: DEFAULT_STATE.outputTokens,
    cacheHitPct: 80.5,
  });
});

it('a retired sort column drops its direction, a current one keeps it', () => {
  expect(parseState('?sort=turnsPerBudget&dir=asc')).toMatchObject({ sortKey: 'aaIndex', sortDir: 'desc' });
  expect(parseState('?sort=name&dir=asc')).toMatchObject({ sortKey: 'name', sortDir: 'asc' });
});
