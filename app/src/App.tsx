import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CompareStrip } from './components/CompareStrip';
import { ControlBar } from './components/ControlBar';
import { ExportPanel, arrowTabKey } from './components/ExportPanel';
import { ModelTable } from './components/ModelTable';
import { FreshnessBanner } from './components/FreshnessBanner';
import { RangePanel, defaultSelection } from './components/RangePanel';
import { StarChart } from './components/StarChart';
import { manifest, models, scoredModels } from './lib/data';
import { formatTotal, oldestDate } from './lib/format';
import { cheapestProvider, priceModels, type PricedModel } from './lib/range';
import { pipelineRows } from './lib/rows';
import type { JobKey, JobSlot } from './lib/types';
import {
  MAX_BUDGET,
  MAX_PINS,
  MIN_BUDGET,
  createUrlWriter,
  parseState,
  type AppState,
  type SortKey,
} from './lib/urlState';

const PANEL_TABS = ['range', 'use'] as const;
type PanelTab = (typeof PANEL_TABS)[number];

const oldestSource = oldestDate(Object.values(manifest.sources).map((source) => source.fetched_at));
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
  const [panelTab, setPanelTab] = useState<PanelTab>('range');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const copyTimer = useRef<number | null>(null);
  const panelTabRefs = useRef<(HTMLButtonElement | null)[]>([]);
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

  const onUse = (job: JobKey, { model }: PricedModel) =>
    setState((s) => {
      const clearing = s.jobs[job]?.modelId === model.id;
      const route = clearing ? null : cheapestProvider(model, s);
      if (!clearing && route === null) return s;
      return { ...s, jobs: { ...s.jobs, [job]: route === null ? null : { modelId: model.id, route } } };
    });

  const onJob = (job: JobKey, slot: JobSlot | null) =>
    setState((s) => ({ ...s, jobs: { ...s.jobs, [job]: slot } }));

  const onExtra = (extra: JobSlot[]) => setState((s) => ({ ...s, extra }));

  const filledJobs = Object.values(state.jobs).filter((slot) => slot !== null).length;

  const panelTabKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = arrowTabKey(event, index, PANEL_TABS.length);
    if (next === null) return;
    setPanelTab(PANEL_TABS[next]);
    panelTabRefs.current[next]?.focus();
  };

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
        <p className="data-date">
          {oldestSource ? (
            <>Oldest data from <time dateTime={oldestSource.toISOString()}>{dataDate.format(oldestSource)}</time></>
          ) : (
            'Data date unknown'
          )}
        </p>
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
            <div className="panel-tabs" role="tablist" aria-label="Side panel">
              <button
                type="button"
                role="tab"
                id="panel-tab-range"
                aria-selected={panelTab === 'range'}
                aria-controls="panel-range"
                tabIndex={panelTab === 'range' ? 0 : -1}
                ref={(el) => {
                  panelTabRefs.current[0] = el;
                }}
                onClick={() => setPanelTab('range')}
                onKeyDown={panelTabKeyDown(0)}
              >
                Models in range
              </button>
              <button
                type="button"
                role="tab"
                id="panel-tab-use"
                aria-selected={panelTab === 'use'}
                aria-controls="panel-use"
                tabIndex={panelTab === 'use' ? 0 : -1}
                ref={(el) => {
                  panelTabRefs.current[1] = el;
                }}
                onClick={() => setPanelTab('use')}
                onKeyDown={panelTabKeyDown(1)}
              >
                Use them{filledJobs > 0 ? ` (${filledJobs})` : ''}
              </button>
            </div>
            <div
              className="explorer-panel-body"
              role="tabpanel"
              id="panel-range"
              aria-labelledby="panel-tab-range"
              hidden={panelTab !== 'range'}
            >
              <h2 id="range-heading" className="visually-hidden">Models in range</h2>
              <RangePanel
                points={points}
                turns={turns}
                selectedId={selectedId}
                jobs={state.jobs}
                onSelect={onSelect}
                onUse={onUse}
              />
            </div>
            <div
              className="explorer-panel-body"
              role="tabpanel"
              id="panel-use"
              aria-labelledby="panel-tab-use"
              hidden={panelTab !== 'use'}
            >
              <ExportPanel
                points={points}
                jobs={state.jobs}
                extra={state.extra}
                inputs={state}
                onJob={onJob}
                onExtra={onExtra}
              />
            </div>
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
            search={state.search}
            onSearch={(v) => patch({ search: v })}
            turns={turns}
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
        <p>
          Scores: <a href="https://artificialanalysis.ai">Artificial Analysis</a> via{' '}
          <a href="https://openrouter.ai/rankings">OpenRouter</a>.
        </p>
      </footer>
    </div>
  );
}
