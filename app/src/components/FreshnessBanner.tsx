import { freshnessLine } from '../lib/format';
import {
  PROVIDER_LABELS,
  providersInMode,
  type Manifest,
  type ProviderMode,
} from '../lib/types';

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
