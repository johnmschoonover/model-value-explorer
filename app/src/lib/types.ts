export type ProviderKey = 'nous' | 'openrouter' | 'google';

/** One provider's pricing row, $ per 1M tokens. Fields may be null (not offered). */
export interface ProviderPrice {
  prompt: number | null;
  completion: number | null;
  input_cache_read: number | null;
  input_cache_write: number | null;
}

/** A row of data/models.json (shape owned by MVE-01 — do not change the pipeline). */
export interface ModelRecord {
  id: string;
  name: string | null;
  aa_index: number | null;
  context_window: number | null;
  modalities: string[] | null;
  provider_pricing: Partial<Record<ProviderKey, ProviderPrice | null>> | null;
}

export interface SourceMeta {
  count: number;
  expires_at: string;
  fetched_at: string;
  status: string;
  ttl_hours: number;
  with_numeric_index?: number;
}

export type SourceKey = 'aa_index' | 'nous_pricing' | 'openrouter_pricing' | 'google_pricing';

/** Shape of data/manifest.json. */
export interface Manifest {
  generated_at: string;
  model_count: number;
  pricing_unit: string;
  sources: Record<SourceKey, SourceMeta>;
}

export type JobKey = 'main' | 'fast' | 'fallback';
export type Route = ProviderKey | 'custom';
export interface JobSlot {
  modelId: string;
  route: Route;
}

export type ProviderMode = ProviderKey | 'cheapest' | 'all';
export type ChartMode = 'overlay' | 'panels';

/** The budget-calculator knobs. */
export interface BudgetInputs {
  /** dollars */
  budget: number;
  /** number of turns the total cost is projected over */
  turns: number;
  /** input tokens per turn */
  inputTokens: number;
  /** percent, 0–100 */
  cacheHitPct: number;
  /** output tokens per turn */
  outputTokens: number;
}

// The provider registry. Adding a provider (mirroring scripts/refresh.py's SourceSpec):
// add the key to ProviderKey/SourceKey, one entry each here, and one colour token
// (--<key>) in both the light and dark blocks of styles.css. Everything else derives.
export const PROVIDER_LABELS: Record<ProviderKey, string> = {
  nous: 'Nous Portal',
  openrouter: 'OpenRouter',
  google: 'Google AI Studio',
};

export interface ProviderAccess {
  keyEnv: string;
  baseUrl: string;
  opencodeId: string;
  opencodeBuiltIn: boolean;
  hermesId: string;
  hermesLogin: boolean;
  litellmPrefix: string;
  litellmApiBase: boolean;
  modelId: (id: string) => string;
}

export const PROVIDER_ACCESS: Record<ProviderKey, ProviderAccess> = {
  nous: {
    keyEnv: 'NOUS_API_KEY',
    baseUrl: 'https://inference-api.nousresearch.com/v1',
    opencodeId: 'nous',
    opencodeBuiltIn: false,
    hermesId: 'nous',
    hermesLogin: true,
    litellmPrefix: 'openai/',
    litellmApiBase: true,
    modelId: (id) => id,
  },
  openrouter: {
    keyEnv: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
    opencodeId: 'openrouter',
    opencodeBuiltIn: true,
    hermesId: 'openrouter',
    hermesLogin: false,
    litellmPrefix: 'openrouter/',
    litellmApiBase: false,
    modelId: (id) => id,
  },
  google: {
    keyEnv: 'GEMINI_API_KEY',
    baseUrl: 'https://generativelanguage.googleapis.com',
    opencodeId: 'google',
    opencodeBuiltIn: true,
    hermesId: 'gemini',
    hermesLogin: false,
    litellmPrefix: 'gemini/',
    litellmApiBase: false,
    modelId: (id) => (id.startsWith('google/') ? id.slice('google/'.length) : id),
  },
};

export const PROVIDERS: ProviderKey[] = ['nous', 'openrouter', 'google'];

/** 'all', 'cheapest' or the single selected provider — the providers a ProviderMode displays. */
export function providersInMode(mode: ProviderMode): ProviderKey[] {
  return mode === 'all' || mode === 'cheapest' ? PROVIDERS : [mode];
}