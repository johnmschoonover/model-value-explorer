import type { BudgetInputs, ChartMode, ProviderMode } from './types';
import { PROVIDERS } from './types';

export type SortKey =
  | 'name'
  | 'aaIndex'
  | 'priceIn'
  | 'priceOut'
  | 'turnCost'
  | 'totalCost'
  | 'turnsPerBudget'
  | 'pointsPerDollar'
  | 'contextWindow';

export type SortDir = 'asc' | 'desc';

/** Everything the app needs to restore a view from a copied link. */
export interface AppState extends BudgetInputs {
  providerMode: ProviderMode;
  chartMode: ChartMode;
  showPareto: boolean;
  /** capability floor on the AA index, 0–100 */
  floor: number;
  search: string;
  sortKey: SortKey;
  sortDir: SortDir;
  /** pinned model ids, at most MAX_PINS */
  pinned: string[];
}

export const MAX_PINS = 4;

export const DEFAULT_STATE: AppState = {
  providerMode: 'nous',
  chartMode: 'overlay',
  showPareto: true,
  budget: 20,
  turns: 1_000,
  inputTokens: 30_000,
  cacheHitPct: 90,
  outputTokens: 2_000,
  floor: 0,
  search: '',
  sortKey: 'aaIndex',
  sortDir: 'desc',
  pinned: [],
};

const PROVIDER_MODES: ProviderMode[] = [...PROVIDERS, 'cheapest', 'all'];
const CHART_MODES: ChartMode[] = ['overlay', 'panels'];
const SORT_KEYS: SortKey[] = [
  'name',
  'aaIndex',
  'priceIn',
  'priceOut',
  'turnCost',
  'totalCost',
  'turnsPerBudget',
  'pointsPerDollar',
  'contextWindow',
];
const SORT_DIRS: SortDir[] = ['asc', 'desc'];

function oneOf<T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.find((v) => v === raw) ?? fallback;
}

function numParam(
  params: URLSearchParams,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = params.get(key);
  if (raw === null) return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min || v > max) return fallback;
  return v;
}

/** Parse a location.search (or bare query string) into app state, tolerating junk. */
export function parseState(search: string): AppState {
  const params = new URLSearchParams(search);
  const pinned = Array.from(
    new Set(
      (params.get('pin') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ).slice(0, MAX_PINS);
  return {
    providerMode: oneOf(params.get('prov'), PROVIDER_MODES, DEFAULT_STATE.providerMode),
    chartMode: oneOf(params.get('chart'), CHART_MODES, DEFAULT_STATE.chartMode),
    showPareto: params.get('pareto') !== '0',
    budget: numParam(params, 'budget', DEFAULT_STATE.budget, 0.01, 1_000_000),
    turns: numParam(params, 'turns', DEFAULT_STATE.turns, 1, 1_000_000_000),
    inputTokens: numParam(params, 'in', DEFAULT_STATE.inputTokens, 0, 100_000_000),
    cacheHitPct: numParam(params, 'cache', DEFAULT_STATE.cacheHitPct, 0, 100),
    outputTokens: numParam(params, 'out', DEFAULT_STATE.outputTokens, 0, 100_000_000),
    floor: numParam(params, 'floor', DEFAULT_STATE.floor, 0, 100),
    search: params.get('q') ?? '',
    sortKey: oneOf(params.get('sort'), SORT_KEYS, DEFAULT_STATE.sortKey),
    sortDir: oneOf(params.get('dir'), SORT_DIRS, DEFAULT_STATE.sortDir),
    pinned,
  };
}

/** Serialize state to a query string (without the leading "?"). */
export function serializeState(state: AppState): string {
  const p = new URLSearchParams();
  p.set('prov', state.providerMode);
  p.set('chart', state.chartMode);
  p.set('pareto', state.showPareto ? '1' : '0');
  p.set('budget', String(state.budget));
  p.set('turns', String(state.turns));
  p.set('in', String(state.inputTokens));
  p.set('cache', String(state.cacheHitPct));
  p.set('out', String(state.outputTokens));
  p.set('floor', String(state.floor));
  if (state.search) p.set('q', state.search);
  p.set('sort', state.sortKey);
  p.set('dir', state.sortDir);
  if (state.pinned.length > 0) p.set('pin', state.pinned.join(','));
  return p.toString();
}

/** Push state into the URL bar without a navigation (shareable link). */
export function replaceUrl(state: AppState): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const qs = serializeState(state);
  window.history.replaceState(null, '', `${window.location.pathname}?${qs}`);
}