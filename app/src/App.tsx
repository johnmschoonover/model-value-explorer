import { useEffect, useMemo, useRef, useState } from 'react';
import { BudgetCalculator } from './components/BudgetCalculator';
import { CompareStrip } from './components/CompareStrip';
import { ModelTable } from './components/ModelTable';
import { ScatterChart, type ScatterSeries } from './components/ScatterChart';
import { FreshnessBanner, ProviderSelector } from './components/ProviderSelector';
import { manifest, models } from './lib/data';
import { displayName } from './lib/names';
import type { FrontierPoint } from './lib/pareto';
import { pipelineRows } from './lib/rows';
import { PROVIDERS, PROVIDER_LABELS, providersInMode, type BudgetInputs } from './lib/types';
import {
  MAX_PINS,
  createUrlWriter,
  parseState,
  type AppState,
  type SortKey,
} from './lib/urlState';
import './styles.css';

const CHART_MODE_OPTIONS = [
  { value: 'overlay', label: 'Overlay' },
  { value: 'panels', label: 'Per-provider panels' },
] as const;

export default function App() {
  // All view state lives in the URL query so a copied link restores the view.
  const [state, setState] = useState<AppState>(() => parseState(window.location.search));
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyTimer = useRef<number | null>(null);
  const [urlWriter] = useState(() => createUrlWriter());

  useEffect(() => {
    urlWriter.schedule(state);
  }, [state, urlWriter]);

  useEffect(
    () => () => {
      urlWriter.flush();
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [urlWriter],
  );

  const patch = (p: Partial<AppState>) => setState((s) => ({ ...s, ...p }));

  const inputs: BudgetInputs = {
    budget: state.budget,
    turns: state.turns,
    inputTokens: state.inputTokens,
    cacheHitPct: state.cacheHitPct,
    outputTokens: state.outputTokens,
  };

  const rows = useMemo(() => pipelineRows(models, state), [state]);

  const modeProviders = providersInMode(state.providerMode);

  const series: ScatterSeries[] = useMemo(
    () =>
      modeProviders.map((p) => {
        const turnsByPoint = new Map<string, number | null>();
        const points: FrontierPoint[] = [];
        for (const r of rows) {
          if (r.provider !== p || r.turnCost === null || r.model.aa_index === null) continue;
          points.push({
            id: r.model.id,
            name: displayName(r.model),
            aaIndex: r.model.aa_index,
            turnCost: r.turnCost,
          });
          turnsByPoint.set(r.model.id, r.turnsPerBudget);
        }
        return { provider: p, points, turnsByPoint };
      }),
    // modeProviders is derived from state.providerMode; rows already depends on state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, rows],
  );

  const pinnedModels = useMemo(
    () =>
      state.pinned
        .map((id) => models.find((m) => m.id === id))
        .filter((m): m is NonNullable<typeof m> => m !== undefined),
    [state.pinned],
  );

  const togglePin = (id: string) =>
    setState((s) => {
      if (s.pinned.includes(id)) {
        return { ...s, pinned: s.pinned.filter((p) => p !== id) };
      }
      if (s.pinned.length >= MAX_PINS) return s;
      return { ...s, pinned: [...s.pinned, id] };
    });

  const onSort = (key: SortKey) =>
    setState((s) => ({
      ...s,
      sortKey: key,
      sortDir: s.sortKey === key ? (s.sortDir === 'asc' ? 'desc' : 'asc') : key === 'name' ? 'asc' : 'desc',
    }));

  const copyLink = () => {
    const done = (ok: boolean) => {
      setCopyStatus(ok ? 'copied' : 'error');
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopyStatus('idle'), 2_000);
    };
    urlWriter.flush();
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(window.location.href).then(
        () => done(true),
        () => done(false),
      );
    } else {
      done(false);
    }
  };

  const nowMs = Date.now();

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>Model Value Explorer</h1>
          <p className="tagline">
            Compare LLM providers by price and capability — Artificial Analysis Intelligence
            Index vs. cost per turn on {PROVIDERS.map((p) => PROVIDER_LABELS[p]).join(', ')}.
          </p>
        </div>
        <button type="button" className="copy-button" onClick={copyLink}>
          {copyStatus === 'copied'
            ? 'Link copied!'
            : copyStatus === 'error'
              ? 'Copy failed'
              : 'Copy link'}
        </button>
      </header>

      <FreshnessBanner mode={state.providerMode} manifest={manifest} nowMs={nowMs} />

      <div className="controls-row">
        <ProviderSelector
          value={state.providerMode}
          onChange={(v) => patch({ providerMode: v })}
        />
      </div>

      <BudgetCalculator inputs={inputs} onChange={(p) => patch(p)} />

      <CompareStrip
        pinnedModels={pinnedModels}
        providerMode={state.providerMode}
        inputs={inputs}
        onUnpin={togglePin}
      />

      <section className="chart-section" aria-label="Value scatter chart">
        <div className="chart-controls">
          <h2>$ / turn vs. AA index</h2>
          <fieldset className="chart-mode">
            <legend className="sr-only">Chart layout</legend>
            {CHART_MODE_OPTIONS.map((m) => (
              <label key={m.value} className="segment">
                <input
                  type="radio"
                  name="chart-mode"
                  value={m.value}
                  checked={state.chartMode === m.value}
                  onChange={() => patch({ chartMode: m.value })}
                />
                <span className="segment-label">{m.label}</span>
              </label>
            ))}
          </fieldset>
          <label className="pareto-toggle">
            <input
              type="checkbox"
              checked={state.showPareto}
              onChange={(e) => patch({ showPareto: e.target.checked })}
            />
            Pareto frontier
          </label>
        </div>
        {state.chartMode === 'overlay' ? (
          <ScatterChart
            series={series}
            showPareto={state.showPareto}
            pinnedIds={state.pinned}
            onPin={togglePin}
          />
        ) : (
          <div className="panels">
            {series.map((s) => (
              <ScatterChart
                key={s.provider}
                series={[s]}
                showPareto={state.showPareto}
                pinnedIds={state.pinned}
                onPin={togglePin}
                title={PROVIDER_LABELS[s.provider]}
              />
            ))}
          </div>
        )}
      </section>

      <ModelTable
        rows={rows}
        providerMode={state.providerMode}
        search={state.search}
        onSearch={(v) => patch({ search: v })}
        floor={state.floor}
        onFloor={(v) => patch({ floor: v })}
        sortKey={state.sortKey}
        sortDir={state.sortDir}
        onSort={onSort}
        pinnedIds={state.pinned}
        onTogglePin={togglePin}
        totalScored={models.filter((m) => m.aa_index !== null).length}
      />

      <footer className="app-footer">
        <p>
          Static build — pricing and index data are baked in at build time; no runtime network
          calls, no telemetry. Prices in {manifest.pricing_unit.replace(/_/g, ' ')}. Capability:
          Artificial Analysis Intelligence Index (0–100).
        </p>
      </footer>
    </div>
  );
}