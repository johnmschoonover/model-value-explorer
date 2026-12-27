import { totalCost, turnCost } from './calc';
import { displayName } from './names';
import { paretoFrontier, type FrontierPoint } from './pareto';
import {
  PROVIDERS,
  type BudgetInputs,
  type ModelRecord,
  type ProviderKey,
  type ProviderMode,
} from './types';

export interface PricedModel {
  model: ModelRecord;
  provider: ProviderKey;
  perTurn: number;
  total: number;
  inRange: boolean;
  onFrontier: boolean;
}

/** The lowest turn-cost provider for m; a tie keeps the earlier one in PROVIDERS. Null when nothing sells it. */
export function cheapestProvider(m: ModelRecord, inputs: BudgetInputs): ProviderKey | null {
  let best: ProviderKey | null = null;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const p of PROVIDERS) {
    const cost = turnCost(m.provider_pricing?.[p] ?? null, inputs);
    if (cost !== null && cost < bestCost) {
      best = p;
      bestCost = cost;
    }
  }
  return best;
}

/**
 * Price every scored model — 'cheapest' and 'all' price on the cheapest provider,
 * a single provider on its own price. Unscored models, unpriced models and totals
 * a log axis cannot show (<= 0) are left out. inRange marks the budget and floor
 * limits; onFrontier is the Pareto frontier of the in-range models only.
 */
export function priceModels(
  models: ModelRecord[],
  mode: ProviderMode,
  inputs: BudgetInputs,
  floor: number,
): PricedModel[] {
  const candidates: { entry: PricedModel; point: FrontierPoint }[] = [];
  for (const m of models) {
    if (m.aa_index === null) continue;
    const provider =
      mode === 'all' || mode === 'cheapest' ? cheapestProvider(m, inputs) : mode;
    if (provider === null) continue;
    const per = turnCost(m.provider_pricing?.[provider] ?? null, inputs);
    if (per === null) continue;
    const total = totalCost(per, inputs.turns);
    if (total === null || !(total > 0)) continue;
    const entry: PricedModel = {
      model: m,
      provider,
      perTurn: per,
      total,
      // In floating point a $9.00 total can land a hair above 9.
      inRange: total <= inputs.budget * (1 + 1e-9) && m.aa_index >= floor,
      onFrontier: false,
    };
    candidates.push({
      entry,
      point: { id: m.id, name: displayName(m), aaIndex: m.aa_index, turnCost: total },
    });
  }
  const inRange = candidates.filter((c) => c.entry.inRange);
  const onFrontier = new Set(
    paretoFrontier(inRange.map((c) => c.point)).map((f) => f.id),
  );
  for (const c of inRange) {
    c.entry.onFrontier = onFrontier.has(c.point.id);
  }
  return candidates.map((c) => c.entry);
}