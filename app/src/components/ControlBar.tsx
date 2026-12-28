import { useState } from 'react';
import { PROVIDERS, PROVIDER_LABELS, type ProviderMode } from '../lib/types';

export interface ControlValues {
  budget: number;
  floor: number;
  turns: number;
  inputTokens: number;
  cacheHitPct: number;
  outputTokens: number;
  providerMode: ProviderMode;
}

interface Props {
  values: ControlValues;
  onChange: (patch: Partial<ControlValues>) => void;
}

type FieldKey = 'budget' | 'floor' | 'turns' | 'inputTokens' | 'cacheHitPct' | 'outputTokens';

interface FieldSpec {
  key: FieldKey;
  label: string;
  min: number;
  max: number;
  step: number | 'any';
  whole: boolean;
  limit: boolean;
}

const FIELDS: FieldSpec[] = [
  { key: 'budget', label: 'Budget, $', min: 0.01, max: 1_000_000, step: 0.01, whole: false, limit: true },
  { key: 'floor', label: 'Minimum AA index', min: 0, max: 100, step: 'any', whole: false, limit: true },
  { key: 'turns', label: 'Turns', min: 1, max: 1_000_000_000, step: 1, whole: true, limit: false },
  { key: 'inputTokens', label: 'Input tokens', min: 0, max: 100_000_000, step: 1, whole: true, limit: false },
  { key: 'cacheHitPct', label: 'Cache hit, %', min: 0, max: 100, step: 'any', whole: false, limit: false },
  { key: 'outputTokens', label: 'Output tokens', min: 0, max: 100_000_000, step: 1, whole: true, limit: false },
];

const MODE_OPTIONS: { value: ProviderMode; label: string }[] = [
  { value: 'cheapest', label: 'Cheapest' },
  ...PROVIDERS.map((p) => ({ value: p, label: PROVIDER_LABELS[p] })),
];

function parseField(field: FieldSpec, text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return null;
  if (value < field.min || value > field.max) return null;
  if (field.whole && !Number.isInteger(value)) return null;
  return value;
}

export function ControlBar({ values, onChange }: Props) {
  const [drafts, setDrafts] = useState<Partial<Record<FieldKey, string>>>({});

  const onText = (field: FieldSpec, text: string) => {
    setDrafts((d) => ({ ...d, [field.key]: text }));
    const value = parseField(field, text);
    if (value !== null) onChange({ [field.key]: value });
  };

  const onLeave = (key: FieldKey) => {
    setDrafts((d) => {
      const next = { ...d };
      delete next[key];
      return next;
    });
  };

  return (
    <div className="control-bar">
      {FIELDS.map((field) => (
        <label key={field.key}>
          {field.label}
          <input
            type="number"
            className={field.limit ? 'limit' : undefined}
            min={field.min}
            max={field.max}
            step={field.step}
            value={drafts[field.key] ?? String(values[field.key])}
            onChange={(e) => onText(field, e.target.value)}
            onBlur={() => onLeave(field.key)}
          />
        </label>
      ))}
      <label>
        Price from
        <select
          value={values.providerMode}
          onChange={(e) => {
            const option = MODE_OPTIONS.find((o) => o.value === e.target.value);
            if (option) onChange({ providerMode: option.value });
          }}
        >
          {MODE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}