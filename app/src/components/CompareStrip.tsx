import { pointsPerDollar, totalCost, turnCost } from '../lib/calc';
import {
  formatContext,
  formatIndex,
  formatMoney,
  formatPoints,
  formatPrice,
  formatTotal,
  formatTurns,
} from '../lib/format';
import { displayName } from '../lib/names';
import {
  PROVIDERS,
  PROVIDER_LABELS,
  type BudgetInputs,
  type ModelRecord,
  type ProviderKey,
  type ProviderMode,
} from '../lib/types';

interface Props {
  pinnedModels: ModelRecord[];
  providerMode: ProviderMode;
  inputs: BudgetInputs;
  onUnpin: (id: string) => void;
}

function ProviderBlock({
  model,
  provider,
  inputs,
  active,
}: {
  model: ModelRecord;
  provider: ProviderKey;
  inputs: BudgetInputs;
  active: boolean;
}) {
  const price = model.provider_pricing?.[provider] ?? null;
  const cost = turnCost(price, inputs);
  return (
    <div className={`compare-provider${active ? ' compare-active' : ''}`}>
      <h4>{PROVIDER_LABELS[provider]}</h4>
      {price == null ? (
        <p className="muted">Not offered on {PROVIDER_LABELS[provider]}.</p>
      ) : (
        <dl>
          <div>
            <dt>In</dt>
            <dd>{formatPrice(price.prompt)} /1M</dd>
          </div>
          <div>
            <dt>Out</dt>
            <dd>{formatPrice(price.completion)} /1M</dd>
          </div>
          <div>
            <dt>Cache read</dt>
            <dd>
              {typeof price.input_cache_read === 'number'
                ? `${formatPrice(price.input_cache_read)} /1M`
                : 'Not listed, counted at the input price'}
            </dd>
          </div>
          <div>
            <dt>$ / turn</dt>
            <dd>{formatMoney(cost)}</dd>
          </div>
          <div>
            <dt>Cost of {formatTurns(inputs.turns)} turns</dt>
            <dd>{formatTotal(totalCost(cost, inputs.turns))}</dd>
          </div>
          <div>
            <dt>Points / $1</dt>
            <dd>{formatPoints(pointsPerDollar(model.aa_index, cost))}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}

export function CompareStrip({ pinnedModels, providerMode, inputs, onUnpin }: Props) {
  if (pinnedModels.length === 0) return null;
  return (
    <section className="compare-strip" aria-label="Pinned models comparison">
      <h2>
        Comparison <span className="muted">({pinnedModels.length}/4 pinned)</span>
      </h2>
      <div className="compare-grid">
        {pinnedModels.map((m) => (
          <article key={m.id} className="compare-card" data-compare-id={m.id}>
            <header>
              <div>
                <h3>{displayName(m)}</h3>
                <p className="model-id">{m.id}</p>
              </div>
              <button
                type="button"
                className="unpin-button"
                aria-label={`Unpin ${displayName(m)}`}
                onClick={() => onUnpin(m.id)}
              >
                ×
              </button>
            </header>
            <dl className="compare-summary">
              <div>
                <dt>AA index</dt>
                <dd>{formatIndex(m.aa_index)}</dd>
              </div>
              <div>
                <dt>Context</dt>
                <dd>{formatContext(m.context_window)}</dd>
              </div>
            </dl>
            {PROVIDERS.map((p) => (
              <ProviderBlock
                key={p}
                model={m}
                provider={p}
                inputs={inputs}
                active={providerMode === p}
              />
            ))}
          </article>
        ))}
      </div>
    </section>
  );
}