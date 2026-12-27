import { pointsPerDollar, resolveCacheReadPrice, turnCost, turnsPerBudget } from './calc';
import { displayName } from './names';
import type { SortDir, SortKey } from './urlState';
import type { BudgetInputs, ModelRecord, ProviderKey, ProviderMode } from './types';

/** One table row. In "both" mode there is one row per (model, provider) pair. */
export interface ModelRow {
  key: string;
  model: ModelRecord;
  /** null only if the row has no provider context (never in practice — single mode always names the provider) */
  provider: ProviderKey;
  priceIn: number | null;
  priceOut: number | null;
  cacheRead: number | null;
  turnCost: number | null;
  turnsPerBudget: number | null;
  pointsPerDollar: number | null;
}

const PROVIDER_ORDER: ProviderKey[] = ['nous', 'openrouter'];

/**
 * Build table rows from the scored models (every model with an aa_index).
 * - Single-provider mode: one row per scored model; price/turn cells are null
 *   ("—") when the model is not offered on that provider.
 * - Both mode: one row per (model, provider) with a price; models without a
 *   price on a provider simply get no row for it.
 */
export function buildRows(models: ModelRecord[], mode: ProviderMode, inputs: BudgetInputs): ModelRow[] {
  const rows: ModelRow[] = [];
  for (const m of models) {
    if (m.aa_index === null) continue;
    const providers: ProviderKey[] =
      mode === 'both'
        ? PROVIDER_ORDER.filter((p) => m.provider_pricing?.[p] != null)
        : [mode];
    for (const provider of providers) {
      const price = m.provider_pricing?.[provider] ?? null;
      const cost = turnCost(price, inputs);
      rows.push({
        key: `${m.id}\u0000${provider}`,
        model: m,
        provider,
        priceIn: price?.prompt ?? null,
        priceOut: price?.completion ?? null,
        cacheRead: resolveCacheReadPrice(price),
        turnCost: cost,
        turnsPerBudget: turnsPerBudget(inputs.budget, cost),
        pointsPerDollar: pointsPerDollar(m.aa_index, cost),
      });
    }
  }
  return rows;
}

/** Capability floor + name search. */
export function filterRows(
  rows: ModelRow[],
  opts: { search: string; floor: number },
): ModelRow[] {
  const q = opts.search.trim().toLowerCase();
  return rows.filter((r) => {
    const idx = r.model.aa_index;
    if (idx !== null && idx < opts.floor) return false;
    if (!q) return true;
    return `${r.model.id} ${displayName(r.model)}`.toLowerCase().includes(q);
  });
}

/** Sort with nulls always last (direction-independent). */
export function sortRows(rows: ModelRow[], key: SortKey, dir: SortDir): ModelRow[] {
  const mul = dir === 'asc' ? 1 : -1;
  const value = (r: ModelRow): string | number | null => {
    switch (key) {
      case 'name':
        return displayName(r.model).toLowerCase();
      case 'aaIndex':
        return r.model.aa_index;
      case 'priceIn':
        return r.priceIn;
      case 'priceOut':
        return r.priceOut;
      case 'turnCost':
        return r.turnCost;
      case 'turnsPerBudget':
        return r.turnsPerBudget;
      case 'pointsPerDollar':
        return r.pointsPerDollar;
      case 'contextWindow':
        return r.model.context_window;
    }
  };
  return [...rows].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (va === vb) return 0;
    return (va < vb ? -1 : 1) * mul;
  });
}

/** Convenience: the full table pipeline. */
export function pipelineRows(
  models: ModelRecord[],
  state: { providerMode: ProviderMode; search: string; floor: number; sortKey: SortKey; sortDir: SortDir } & BudgetInputs,
): ModelRow[] {
  const rows = buildRows(models, state.providerMode, {
    budget: state.budget,
    inputTokens: state.inputTokens,
    cacheHitPct: state.cacheHitPct,
    outputTokens: state.outputTokens,
  });
  return sortRows(filterRows(rows, { search: state.search, floor: state.floor }), state.sortKey, state.sortDir);
}