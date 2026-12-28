import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { turnCost } from '../lib/calc';
import { models } from '../lib/data';
import {
  blanks,
  forClipboard,
  toHermes,
  toLiteLLM,
  toOpenCode,
  toPrompt,
  type ExportInput,
  type ExportResult,
} from '../lib/exporters';
import { displayName } from '../lib/names';
import { cheapestProvider, type PricedModel } from '../lib/range';
import type { BudgetInputs, JobKey, JobSlot, ModelRecord, ProviderKey } from '../lib/types';
import { PROVIDERS, PROVIDER_LABELS } from '../lib/types';

const JOBS: { key: JobKey; label: string; note: string }[] = [
  { key: 'main', label: 'Main', note: 'hard work' },
  { key: 'fast', label: 'Fast', note: 'small jobs' },
  { key: 'fallback', label: 'Fallback', note: 'if Main fails' },
];

type FormatKey = 'opencode' | 'hermes' | 'litellm' | 'prompt';

const FORMATS: { key: FormatKey; label: string }[] = [
  { key: 'opencode', label: 'OpenCode' },
  { key: 'hermes', label: 'Hermes' },
  { key: 'litellm', label: 'LiteLLM' },
  { key: 'prompt', label: 'Prompt' },
];

const EXPORTERS: Record<FormatKey, (input: ExportInput, models: ModelRecord[]) => ExportResult> = {
  opencode: toOpenCode,
  hermes: toHermes,
  litellm: toLiteLLM,
  prompt: toPrompt,
};

const BLANK_SPLIT = /(⟦[^⟦⟧]+⟧)/;

export interface SellingRow {
  route: ProviderKey;
  perTurn: number;
}

/** Every provider that prices a real turn-cost for this model, cheapest first. */
export function providersSelling(modelId: string, inputs: BudgetInputs): SellingRow[] {
  const model = models.find((m) => m.id === modelId);
  if (!model) return [];
  const rows: SellingRow[] = [];
  for (const route of PROVIDERS) {
    const perTurn = turnCost(model.provider_pricing?.[route] ?? null, inputs);
    if (perTurn !== null) rows.push({ route, perTurn });
  }
  return rows.sort((a, b) => a.perTurn - b.perTurn);
}

interface RankedModel {
  id: string;
  name: string;
  score: number | null;
  inRange: boolean;
}

function rankModels(a: RankedModel, b: RankedModel): number {
  if (a.score === b.score) return 0;
  if (a.score === null) return 1;
  if (b.score === null) return -1;
  return b.score - a.score;
}

function rankedMenu(points: PricedModel[]): RankedModel[] {
  const seen = new Map<string, RankedModel>();
  for (const p of points) {
    const entry = seen.get(p.model.id);
    if (entry) {
      entry.inRange = entry.inRange || p.inRange;
      continue;
    }
    seen.set(p.model.id, {
      id: p.model.id,
      name: displayName(p.model),
      score: p.model.aa_index,
      inRange: p.inRange,
    });
  }
  return [...seen.values()].sort(rankModels);
}

function renderOutput(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  for (const part of text.split(BLANK_SPLIT)) {
    if (!part) continue;
    const blank = part.startsWith('⟦') && part.endsWith('⟧');
    nodes.push(
      blank ? (
        <span className="export-blank" key={nodes.length}>{part}</span>
      ) : (
        <Fragment key={nodes.length}>{part}</Fragment>
      ),
    );
  }
  return nodes;
}

/** Moves tab focus with the arrow keys; null when the key is not an arrow. */
export function arrowTabKey(event: KeyboardEvent, index: number, count: number): number | null {
  const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (delta === 0) return null;
  event.preventDefault();
  return (index + delta + count) % count;
}

interface Props {
  points: PricedModel[];
  jobs: Record<JobKey, JobSlot | null>;
  inputs: BudgetInputs;
  onJob(job: JobKey, slot: JobSlot | null): void;
}

export function ExportPanel({ points, jobs, inputs, onJob }: Props) {
  const [format, setFormat] = useState<FormatKey>('opencode');
  const [app, setApp] = useState('');
  const [language, setLanguage] = useState('');
  const [copy, setCopy] = useState<'idle' | 'copied' | 'selected'>('idle');
  const copyTimer = useRef<number | null>(null);
  const codeRef = useRef<HTMLPreElement | null>(null);
  const formatTabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const formatId = useId();

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const menu = useMemo(() => rankedMenu(points), [points]);
  const inRangeModels = menu.filter((m) => m.inRange);
  const outsideModels = menu.filter((m) => !m.inRange);

  const result = useMemo(
    () =>
      EXPORTERS[format](
        {
          main: jobs.main,
          fast: jobs.fast,
          fallback: jobs.fallback,
          // The endpoint and extra-model UI arrive with MVE-18; the exporters take placeholders meanwhile.
          extra: [],
          endpoint: { baseUrl: '', keyEnv: '', modelNames: {} },
          inputs,
          app,
          language,
        },
        models,
      ),
    [format, jobs, inputs, app, language],
  );

  const chooseModel = (key: JobKey, modelId: string) => {
    if (!modelId) {
      onJob(key, null);
      return;
    }
    const model = models.find((m) => m.id === modelId);
    const route = model ? cheapestProvider(model, inputs) : null;
    if (route !== null) onJob(key, { modelId, route });
  };

  const blankCount = blanks(result.text).length;
  const copyLabel =
    copy === 'copied'
      ? 'Copied'
      : copy === 'selected'
        ? 'Selected, press copy'
        : blankCount === 0
          ? 'Copy'
          : blankCount === 1
            ? 'Copy with 1 blank'
            : `Copy with ${blankCount} blanks`;

  const copyText = async () => {
    let ok = true;
    try {
      await navigator.clipboard.writeText(forClipboard(result.text));
    } catch {
      ok = false;
      const node = codeRef.current;
      const selection = window.getSelection();
      if (node && selection) {
        selection.removeAllRanges();
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.addRange(range);
      }
    }
    setCopy(ok ? 'copied' : 'selected');
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopy('idle'), 2_000);
  };

  return (
    <div className="export-panel">
      <h3>Fill in your models</h3>
      <p className="mut">Pick a model for each job. The config below fills itself in.</p>
      {JOBS.map((job) => {
        const slot = jobs[job.key];
        const selling = slot ? providersSelling(slot.modelId, inputs) : [];
        const missingModel = slot && !menu.some((m) => m.id === slot.modelId) ? slot.modelId : null;
        const savedModel = missingModel ? models.find((m) => m.id === missingModel) : undefined;
        const outside = savedModel
          ? [...outsideModels, { id: savedModel.id, name: displayName(savedModel), score: savedModel.aa_index, inRange: false }].sort(rankModels)
          : outsideModels;
        const unavailableRoute = slot && !selling.some((row) => row.route === slot.route);
        return (
          <div key={job.key} className="job-row" data-job={job.key} data-empty={slot ? undefined : 'true'}>
            <p className="job-name">
              <strong>{job.label}</strong> <span className="mut">({job.note})</span>
            </p>
            <select
              aria-label={`${job.label} model`}
              value={slot?.modelId ?? ''}
              onChange={(e) => chooseModel(job.key, e.target.value)}
            >
              <option value="">Choose a model</option>
              <optgroup label="In your range">
                {inRangeModels.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </optgroup>
              <optgroup label="Outside your limits">
                {missingModel && !savedModel && (
                  <option value={missingModel} disabled>{missingModel} (unavailable)</option>
                )}
                {outside.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </optgroup>
            </select>
            <select
              aria-label={`${job.label} provider`}
              value={slot?.route ?? ''}
              disabled={!slot || selling.length === 0}
              onChange={(e) => {
                const found = selling.find((row) => row.route === e.target.value);
                if (slot && found) onJob(job.key, { ...slot, route: found.route });
              }}
            >
              {!slot && <option value="">Provider</option>}
              {slot && unavailableRoute && (
                <option value={slot.route} disabled>
                  {slot.route === 'custom' ? 'My endpoint' : PROVIDER_LABELS[slot.route]} (unavailable)
                </option>
              )}
              {selling.map((row) => (
                <option key={row.route} value={row.route}>{PROVIDER_LABELS[row.route]}</option>
              ))}
            </select>
          </div>
        );
      })}
      <div className="format-tabs" role="tablist" aria-label="Format">
        {FORMATS.map((f, i) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            id={`${formatId}-tab-${f.key}`}
            aria-controls={`${formatId}-output-${f.key}`}
            aria-selected={format === f.key}
            tabIndex={format === f.key ? 0 : -1}
            ref={(el) => {
              formatTabRefs.current[i] = el;
            }}
            onClick={() => setFormat(f.key)}
            onKeyDown={(e) => {
              const next = arrowTabKey(e, i, FORMATS.length);
              if (next === null) return;
              setFormat(FORMATS[next].key);
              formatTabRefs.current[next]?.focus();
            }}
          >
            {f.label}
          </button>
        ))}
      </div>
      {FORMATS.map(({ key }) => (
        <div
          key={key}
          id={`${formatId}-output-${key}`}
          role="tabpanel"
          aria-labelledby={`${formatId}-tab-${key}`}
          hidden={format !== key}
        >
          {format === key && (
            <>
              {key === 'prompt' && (
                <div className="prompt-fields">
                  <label>
                    Your app
                    <input value={app} placeholder="e.g. my recipe site" onChange={(e) => setApp(e.target.value)} />
                  </label>
                  <label>
                    Language or framework
                    <input value={language} placeholder="e.g. Next.js" onChange={(e) => setLanguage(e.target.value)} />
                  </label>
                </div>
              )}
              <div className="export-file">
                <code>{result.fileName}</code>
                <button type="button" className="copy-button" onClick={copyText}>{copyLabel}</button>
              </div>
              <pre className={key === 'prompt' ? 'export-code export-code--prompt' : 'export-code'} tabIndex={0} ref={codeRef}>
                {renderOutput(result.text)}
              </pre>
              <ul className="export-notes">
                {result.keys.length > 0 && (
                  <li>Set {result.keys.join(' and ')} yourself. Keys are never asked for here.</li>
                )}
                {result.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
