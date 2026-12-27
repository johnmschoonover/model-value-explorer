import { pointsPerDollar, resolveCacheReadPrice, totalCost, turnCost, turnsPerBudget } from './calc';
import { displayName } from './names';
import { cheapestProvider } from './range';
import type { SortDir, SortKey } from './urlState';
import { PROVIDERS, type BudgetInputs, type ModelRecord, type ProviderKey, type ProviderMode } from './types';

/** One table row. In "all" mode there is one row per (model, provider) pair. */
export interface ModelRow {
  key: string;
  model: ModelRecord;
  /** null only if the row has no provider context (never in practice — single mode always names the provider) */
  provider: ProviderKey;
  priceIn: number | null;
  priceOut: number | null;
  cacheRead: number | null;
  turnCost: number | null;
  totalCost: number | null;
  turnsPerBudget: number | null;
  pointsPerDollar: number | null;
}

/**
 * Build table rows from the scored models (every model with an aa_index).
 * - Single-provider mode: one row per scored model; price/turn cells are null
 *   ("—") when the model is not offered on that provider.
 * - "all" mode: one row per (model, provider) with a price; models without a
 *   price on a provider simply get no row for it.
 * - "cheapest" mode: one row per scored model, on its cheapest provider.
 */
export function buildRows(models: ModelRecord[], mode: ProviderMode, inputs: BudgetInputs): ModelRow[] {
  const rows: ModelRow[] = [];
  for (const m of models) {
    if (m.aa_index === null) continue;
    let providers: ProviderKey[];
    if (mode === 'all') {
      providers = PROVIDERS.filter((p) => m.provider_pricing?.[p] != null);
    } else if (mode === 'cheapest') {
      const cheapest = cheapestProvider(m, inputs);
      providers = cheapest === null ? [] : [cheapest];
    } else {
      providers = [mode];
    }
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
        totalCost: totalCost(cost, inputs.turns),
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
      case 'totalCost':
        return r.totalCost;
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
    turns: state.turns,
    inputTokens: state.inputTokens,
    cacheHitPct: state.cacheHitPct,
    outputTokens: state.outputTokens,
  });
  return sortRows(filterRows(rows, { search: state.search, floor: state.floor }), state.sortKey, state.sortDir);
}