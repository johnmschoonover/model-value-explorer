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
import { MAX_EXTRA } from '../lib/urlState';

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

function renderNote(note: string): ReactNode[] {
  return note.split('`').map((part, i) => (i % 2 === 1 ? <code key={i}>{part}</code> : <Fragment key={i}>{part}</Fragment>));
}

/** Moves tab focus with the arrow keys; null when the key is not an arrow. */
export function arrowTabKey(event: KeyboardEvent, index: number, count: number): number | null {
  const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (delta === 0) return null;
  event.preventDefault();
  return (index + delta + count) % count;
}

function missingRanked(
  modelId: string,
  menu: RankedModel[],
  outside: RankedModel[],
): { missing: string | null; outside: RankedModel[] } {
  if (!modelId || menu.some((m) => m.id === modelId)) return { missing: null, outside };
  const saved = models.find((m) => m.id === modelId);
  if (!saved) return { missing: modelId, outside };
  return {
    missing: null,
    outside: [...outside, { id: saved.id, name: displayName(saved), score: saved.aa_index, inRange: false }].sort(rankModels),
  };
}

interface ModelMenuProps {
  label: string;
  value: string;
  menu: RankedModel[];
  inRange: RankedModel[];
  outside: RankedModel[];
  onChange(modelId: string): void;
}

function ModelMenu({ label, value, menu, inRange, outside, onChange }: ModelMenuProps) {
  const { missing, outside: outsideAll } = missingRanked(value, menu, outside);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a model</option>
      <optgroup label="In your range">
        {inRange.map((m) => (
          <option key={m.id} value={m.id}>{m.name}</option>
        ))}
      </optgroup>
      <optgroup label="Outside your limits">
        {missing && (
          <option value={missing} disabled>{missing} (unavailable)</option>
        )}
        {outsideAll.map((m) => (
          <option key={m.id} value={m.id}>{m.name}</option>
        ))}
      </optgroup>
    </select>
  );
}

interface ProviderMenuProps {
  label: string;
  slot: JobSlot | null;
  selling: SellingRow[];
  onChange(slot: JobSlot): void;
}

function ProviderMenu({ label, slot, selling, onChange }: ProviderMenuProps) {
  const hasModel = Boolean(slot?.modelId);
  const unavailable = Boolean(
    slot && slot.modelId && slot.route !== 'custom' && !selling.some((row) => row.route === slot.route),
  );
  return (
    <select
      aria-label={label}
      value={hasModel && slot ? slot.route : ''}
      disabled={!hasModel}
      onChange={(e) => {
        if (!slot) return;
        const route = e.target.value;
        if (route === 'custom') {
          onChange({ ...slot, route });
          return;
        }
        const found = selling.find((row) => row.route === route);
        if (found) onChange({ ...slot, route: found.route });
      }}
    >
      {!hasModel && <option value="">Provider</option>}
      {slot && unavailable && (
        <option value={slot.route} disabled>
          {slot.route === 'custom' ? 'My endpoint' : PROVIDER_LABELS[slot.route]} (unavailable)
        </option>
      )}
      {selling.map((row) => (
        <option key={row.route} value={row.route}>{PROVIDER_LABELS[row.route]}</option>
      ))}
      <option value="custom">My endpoint</option>
    </select>
  );
}

function looksLikeKey(value: string): boolean {
  const text = value.trim();
  if (/^(sk-|AIza|gsk_|hf_|ghp_|xai-)/.test(text)) return true;
  if (text.length > 30 && !text.includes('_')) return true;
  return text.length >= 20 && /[a-z]/.test(text) && /[A-Z]/.test(text) && /\d/.test(text);
}

function isVariableName(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

function extraLabel(slot: JobSlot): string {
  const model = models.find((m) => m.id === slot.modelId);
  if (model) return displayName(model);
  return slot.modelId || 'model';
}

interface Props {
  points: PricedModel[];
  jobs: Record<JobKey, JobSlot | null>;
  extra: JobSlot[];
  inputs: BudgetInputs;
  onJob(job: JobKey, slot: JobSlot | null): void;
  onExtra(extra: JobSlot[]): void;
}

export function ExportPanel({ points, jobs, extra, inputs, onJob, onExtra }: Props) {
  const [format, setFormat] = useState<FormatKey>('opencode');
  const [app, setApp] = useState('');
  const [language, setLanguage] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [keyEnv, setKeyEnv] = useState('');
  const [keyRefused, setKeyRefused] = useState(false);
  const [modelNames, setModelNames] = useState<Record<string, string>>({});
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

  const allSlots = [...JOBS.map((job) => jobs[job.key]), ...extra];
  const usesEndpoint = allSlots.some((slot) => slot?.route === 'custom');
  const customModelIds: string[] = [];
  for (const slot of allSlots) {
    if (slot?.route === 'custom' && slot.modelId && !customModelIds.includes(slot.modelId)) {
      customModelIds.push(slot.modelId);
    }
  }
  const keyName = isVariableName(keyEnv.trim()) ? keyEnv.trim() : '';

  const changeKeyEnv = (value: string) => {
    const refused = looksLikeKey(value);
    setKeyRefused(refused);
    setKeyEnv(refused ? '' : value);
  };

  const result = useMemo(
    () =>
      EXPORTERS[format](
        {
          main: jobs.main,
          fast: jobs.fast,
          fallback: jobs.fallback,
          extra,
          endpoint: { baseUrl, keyEnv: keyName, modelNames },
          inputs,
          app,
          language,
        },
        models,
      ),
    [format, jobs, extra, inputs, app, language, baseUrl, keyName, modelNames],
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

  const chooseExtraModel = (index: number, modelId: string) =>
    onExtra(
      extra.map((slot, i) => {
        if (i !== index) return slot;
        if (!modelId) return { ...slot, modelId: '' };
        const model = models.find((m) => m.id === modelId);
        const route = model ? cheapestProvider(model, inputs) : null;
        return route === null ? slot : { modelId, route };
      }),
    );

  const setExtraRoute = (index: number, next: JobSlot) =>
    onExtra(extra.map((slot, i) => (i === index ? next : slot)));

  const addExtra = () => {
    if (extra.length >= MAX_EXTRA) return;
    onExtra([...extra, { modelId: '', route: 'nous' }]);
  };

  const removeExtra = (index: number) => onExtra(extra.filter((_, i) => i !== index));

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
        return (
          <div key={job.key} className="job-row" data-job={job.key} data-empty={slot ? undefined : 'true'}>
            <p className="job-name">
              <strong>{job.label}</strong> <span className="mut">({job.note})</span>
            </p>
            <ModelMenu
              label={`${job.label} model`}
              value={slot?.modelId ?? ''}
              menu={menu}
              inRange={inRangeModels}
              outside={outsideModels}
              onChange={(modelId) => chooseModel(job.key, modelId)}
            />
            <ProviderMenu
              label={`${job.label} provider`}
              slot={slot}
              selling={selling}
              onChange={(next) => onJob(job.key, next)}
            />
          </div>
        );
      })}
      {extra.map((slot, index) => (
        <div key={index} className="job-row extra-row" data-extra={index}>
          <ModelMenu
            label={`Extra ${index + 1} model`}
            value={slot.modelId}
            menu={menu}
            inRange={inRangeModels}
            outside={outsideModels}
            onChange={(modelId) => chooseExtraModel(index, modelId)}
          />
          <ProviderMenu
            label={`Extra ${index + 1} provider`}
            slot={slot}
            selling={slot.modelId ? providersSelling(slot.modelId, inputs) : []}
            onChange={(next) => setExtraRoute(index, next)}
          />
          <button type="button" className="remove-extra" onClick={() => removeExtra(index)}>
            Remove {extraLabel(slot)}
          </button>
        </div>
      ))}
      <button type="button" className="add-extra" disabled={extra.length >= MAX_EXTRA} onClick={addExtra}>
        Add another
      </button>
      {usesEndpoint && (
        <div className="endpoint-fields">
          <label>
            Base URL
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </label>
          <label>
            Key variable name
            <input value={keyEnv} placeholder="MY_API_KEY" autoComplete="off" onChange={(e) => changeKeyEnv(e.target.value)} />
          </label>
          <p className="field-hint">The name of the variable, not the key itself.</p>
          {keyRefused && (
            <p className="field-warning" role="alert">
              That looks like a key. Enter the variable's name instead.
            </p>
          )}
          {keyEnv.trim() !== '' && keyName === '' && (
            <p className="field-warning" role="alert">
              Use only letters, numbers and underscores, and don't start with a number.
            </p>
          )}
          {customModelIds.map((id) => (
            <label key={id}>
              Model name on your endpoint
              <input
                value={modelNames[id] ?? ''}
                placeholder={id}
                onChange={(e) => setModelNames((prev) => ({ ...prev, [id]: e.target.value }))}
              />
            </label>
          ))}
        </div>
      )}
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
                  <li key={note}>{renderNote(note)}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
