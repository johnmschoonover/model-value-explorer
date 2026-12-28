import { useEffect, useMemo, useRef, useState } from 'react';
import { CompareStrip } from './components/CompareStrip';
import { ControlBar } from './components/ControlBar';
import { ModelTable } from './components/ModelTable';
import { FreshnessBanner } from './components/ProviderSelector';
import { RangePanel, defaultSelection } from './components/RangePanel';
import { StarChart } from './components/StarChart';
import { manifest, models, scoredModels } from './lib/data';
import { formatTotal } from './lib/format';
import { priceModels, type PricedModel } from './lib/range';
import { pipelineRows } from './lib/rows';
import type { JobKey } from './lib/types';
import {
  MAX_BUDGET,
  MAX_PINS,
  MIN_BUDGET,
  createUrlWriter,
  parseState,
  type AppState,
  type SortKey,
} from './lib/urlState';

const oldestSource = new Date(Math.min(
  ...Object.values(manifest.sources).map((source) => Date.parse(source.fetched_at)),
));
const dataDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });

function clampBudget(budget: number): number {
  return Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, budget));
}

function budgetAbove(points: PricedModel[]): number {
  const largest = points.reduce((max, { total }) => Math.max(max, total), 0);
  const cents = Math.round(largest * 100);
  return clampBudget((cents / 100 > largest ? cents : cents + 1) / 100);
}

export default function App() {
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
  const { budget, turns, inputTokens, cacheHitPct, outputTokens, floor, providerMode } = state;
  const points = useMemo(() => {
    const priced = priceModels(models, providerMode, { budget, turns, inputTokens, cacheHitPct, outputTokens }, floor);
    if (budget !== MAX_BUDGET) return priced;
    // Over-cap points cannot dominate cheaper points, so the remaining frontier still holds.
    return priced.map((p) => p.total > MAX_BUDGET ? { ...p, inRange: false, onFrontier: false } : p);
  }, [providerMode, budget, turns, inputTokens, cacheHitPct, outputTokens, floor]);
  const selectedId = points.some((p) => p.model.id === state.selected)
    ? state.selected
    : defaultSelection(points);
  const onSelect = (selected: string) => patch({ selected });
  const clearLimits = () => patch({ budget: budgetAbove(points), floor: 0, selected: selectedId ?? state.selected });
  const overCap = budget === MAX_BUDGET && points.some((p) => p.total > MAX_BUDGET);

  const rows = useMemo(() => pipelineRows(models, state), [state]);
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

  const onUse = (job: JobKey, { model, provider }: PricedModel) =>
    setState((s) => ({
      ...s,
      jobs: {
        ...s.jobs,
        [job]: s.jobs[job]?.modelId === model.id ? null : { modelId: model.id, route: provider },
      },
    }));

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

  return (
    <div className="app">
      <header className="app-header">
        <h1>Model Value Explorer</h1>
        <p className="data-date">Oldest data from <time dateTime={oldestSource.toISOString()}>{dataDate.format(oldestSource)}</time></p>
        <div className="header-actions">
          <button type="button" className="copy-button" onClick={clearLimits}>Clear limits</button>
          <button type="button" className="copy-button" onClick={copyLink}>
            {copyStatus === 'copied'
              ? 'Link copied!'
              : copyStatus === 'error'
                ? 'Copy failed'
                : 'Copy link'}
          </button>
        </div>
      </header>

      <main>
        <ControlBar values={state} onChange={patch} />
        {overCap && (
          <p className="budget-status" role="status">
            Budget capped at {formatTotal(MAX_BUDGET)}. Some models are still over budget.
          </p>
        )}
        <div className="explorer-grid">
          <StarChart
            points={points}
            budget={budget}
            floor={floor}
            turns={turns}
            selectedId={selectedId}
            onBudget={(value) => patch({ budget: clampBudget(value) })}
            onFloor={(value) => patch({ floor: value })}
            onSelect={onSelect}
          />
          <aside className="explorer-panel" aria-labelledby="range-heading">
            <h2 id="range-heading">Models in range</h2>
            <RangePanel
              points={points}
              turns={turns}
              selectedId={selectedId}
              jobs={state.jobs}
              onSelect={onSelect}
              onUse={onUse}
            />
          </aside>
        </div>

        <div className="results">
          <CompareStrip
            pinnedModels={pinnedModels}
            providerMode={providerMode}
            inputs={state}
            onUnpin={togglePin}
          />
          <ModelTable
            rows={rows}
            providerMode={providerMode}
            search={state.search}
            onSearch={(v) => patch({ search: v })}
            floor={floor}
            onFloor={(v) => patch({ floor: v })}
            sortKey={state.sortKey}
            sortDir={state.sortDir}
            onSort={onSort}
            pinnedIds={state.pinned}
            onTogglePin={togglePin}
            totalScored={scoredModels.length}
          />
        </div>
      </main>

      <footer className="app-footer">
        <FreshnessBanner mode="cheapest" manifest={manifest} nowMs={Date.now()} />
        <p>
          Static build — pricing and index data are baked in at build time; no runtime network
          calls, no telemetry. Prices in {manifest.pricing_unit.replace(/_/g, ' ')}. Capability:
          Artificial Analysis Intelligence Index (0–100).
        </p>
      </footer>
    </div>
  );
}
