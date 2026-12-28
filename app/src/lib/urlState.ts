import type { BudgetInputs, ChartMode, JobKey, JobSlot, ProviderMode, Route } from './types';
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
  selected: string | null;
  jobs: Record<JobKey, JobSlot | null>;
  extra: JobSlot[];
}

export const MAX_PINS = 4;
export const MAX_EXTRA = 8;
export const MIN_BUDGET = 0.01;
export const MAX_BUDGET = 1_000_000;

export const DEFAULT_STATE: AppState = {
  providerMode: 'cheapest',
  chartMode: 'overlay',
  showPareto: true,
  budget: 40,
  turns: 1_000,
  inputTokens: 30_000,
  cacheHitPct: 80,
  outputTokens: 2_000,
  floor: 45,
  search: '',
  sortKey: 'aaIndex',
  sortDir: 'desc',
  pinned: [],
  selected: null,
  jobs: { main: null, fast: null, fallback: null },
  extra: [],
};

const PROVIDER_MODES: ProviderMode[] = [...PROVIDERS, 'cheapest'];
const ROUTES: Route[] = [...PROVIDERS, 'custom'];
const JOB_KEYS: JobKey[] = ['main', 'fast', 'fallback'];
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

function parseJob(raw: string | null): JobSlot | null {
  if (!raw) return null;
  const cut = raw.indexOf(':');
  if (cut < 0) return null;
  const route = ROUTES.find((r) => r === raw.slice(0, cut));
  const modelId = raw.slice(cut + 1);
  if (!route || !modelId) return null;
  return { modelId, route };
}

function parseJobs(params: URLSearchParams): Record<JobKey, JobSlot | null> {
  return {
    main: parseJob(params.get('main')),
    fast: parseJob(params.get('fast')),
    fallback: parseJob(params.get('fallback')),
  };
}

function parseExtra(raw: string | null): JobSlot[] {
  const seen = new Set<string>();
  const out: JobSlot[] = [];
  for (const part of (raw ?? '').split(',')) {
    const job = parseJob(part);
    if (!job) continue;
    const key = `${job.route}:${job.modelId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(job);
    if (out.length === MAX_EXTRA) break;
  }
  return out;
}

function formatJob(job: JobSlot): string {
  return `${job.route}:${job.modelId}`;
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
    budget: numParam(params, 'budget', DEFAULT_STATE.budget, MIN_BUDGET, MAX_BUDGET),
    turns: numParam(params, 'turns', DEFAULT_STATE.turns, 1, 1_000_000_000),
    inputTokens: numParam(params, 'in', DEFAULT_STATE.inputTokens, 0, 100_000_000),
    cacheHitPct: numParam(params, 'cache', DEFAULT_STATE.cacheHitPct, 0, 100),
    outputTokens: numParam(params, 'out', DEFAULT_STATE.outputTokens, 0, 100_000_000),
    floor: numParam(params, 'floor', DEFAULT_STATE.floor, 0, 100),
    search: params.get('q') ?? '',
    sortKey: oneOf(params.get('sort'), SORT_KEYS, DEFAULT_STATE.sortKey),
    sortDir: oneOf(params.get('dir'), SORT_DIRS, DEFAULT_STATE.sortDir),
    pinned,
    selected: params.get('sel') || null,
    jobs: parseJobs(params),
    extra: parseExtra(params.get('extra')),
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
  if (state.selected) p.set('sel', state.selected);
  for (const key of JOB_KEYS) {
    const job = state.jobs[key];
    if (job) p.set(key, formatJob(job));
  }
  if (state.extra.length > 0) p.set('extra', state.extra.map(formatJob).join(','));
  return p.toString();
}

/** Push state into the URL bar without a navigation (shareable link). */
export function replaceUrl(state: AppState): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const qs = serializeState(state);
  window.history.replaceState(null, '', `${window.location.pathname}?${qs}`);
}

/** Debounced URL writer; Safari rejects rapid replaceState calls. */
export function createUrlWriter(delayMs = 200): { schedule(state: AppState): void; flush(): void } {
  let pending: AppState | null = null;
  let timer: number | null = null;

  const writeNow = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (pending === null) return;
    const state = pending;
    pending = null;
    replaceUrl(state);
  };

  return {
    schedule(state: AppState) {
      pending = state;
      if (timer === null) timer = window.setTimeout(writeNow, delayMs);
    },
    flush: writeNow,
  };
}