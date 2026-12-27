import { freshnessLine } from '../lib/format';
import {
  PROVIDERS,
  PROVIDER_LABELS,
  providersInMode,
  type Manifest,
  type ProviderMode,
} from '../lib/types';

const MODES: { value: ProviderMode; label: string }[] = [
  ...PROVIDERS.map((p) => ({ value: p, label: PROVIDER_LABELS[p] })),
  { value: 'all', label: 'All (overlay)' },
];

export function ProviderSelector({
  value,
  onChange,
}: {
  value: ProviderMode;
  onChange: (v: ProviderMode) => void;
}) {
  return (
    <fieldset className="provider-selector">
      <legend>Price source</legend>
      <div className="segmented">
        {MODES.map((m) => (
          <label key={m.value} className="segment">
            <input
              type="radio"
              name="provider-mode"
              value={m.value}
              checked={value === m.value}
              onChange={() => onChange(m.value)}
            />
            <span className="segment-label">{m.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function FreshnessBanner({
  mode,
  manifest,
  nowMs,
}: {
  mode: ProviderMode;
  manifest: Manifest;
  nowMs: number;
}) {
  const lines: string[] = [];
  for (const p of providersInMode(mode)) {
    const src = manifest.sources[`${p}_pricing`];
    if (src) {
      lines.push(
        freshnessLine(`${PROVIDER_LABELS[p]} pricing`, src.fetched_at, src.expires_at, nowMs),
      );
    }
  }
  const aa = manifest.sources.aa_index;
  if (aa) {
    lines.push(freshnessLine('AA index', aa.fetched_at, aa.expires_at, nowMs));
  }
  return (
    <ul className="freshness" aria-label="Data freshness">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}