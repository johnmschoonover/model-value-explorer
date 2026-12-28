/** Duration formatting for the freshness banner, e.g. "2h", "22h", "1d", "6d". */
export function humanizeDuration(ms: number): string {
  const hours = Math.floor(Math.abs(ms) / 3_600_000);
  if (hours < 1) return 'under 1h';
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function updatedAgo(iso: string | null, nowMs: number): string {
  const t = Date.parse(iso ?? '');
  if (Number.isNaN(t)) return 'unknown';
  const diff = nowMs - t;
  if (diff < 3_600_000) return 'just now';
  if (diff <= 0) return 'just now';
  return `${humanizeDuration(diff)} ago`;
}

export function refreshesIn(iso: string | null, nowMs: number): string {
  const t = Date.parse(iso ?? '');
  if (Number.isNaN(t)) return 'unknown';
  const diff = t - nowMs;
  if (diff <= 0) return 'due now';
  return `in ${humanizeDuration(diff)}`;
}

/** The oldest readable date, or null when there is none. */
export function oldestDate(isoDates: (string | null)[]): Date | null {
  const times = isoDates.map((iso) => Date.parse(iso ?? '')).filter((t) => !Number.isNaN(t));
  return times.length === 0 ? null : new Date(Math.min(...times));
}

/** e.g. "Nous pricing: updated 2h ago · refreshes in 22h" */
export function freshnessLine(label: string, fetchedAt: string | null, expiresAt: string | null, nowMs: number): string {
  return `${label}: updated ${updatedAgo(fetchedAt, nowMs)} · refreshes ${refreshesIn(expiresAt, nowMs)}`;
}

const priceFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const sigFmt = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 4 });
const turnsFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const intFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** $/1M token price, e.g. "$0.8", "$0.02". */
export function formatPrice(n: number | null): string {
  return n === null || !Number.isFinite(n) ? '—' : `$${priceFmt.format(n)}`;
}

/** Per-turn money, e.g. "$0.0241". */
export function formatMoney(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  if (n === 0) return '$0';
  return `$${sigFmt.format(n)}`;
}

/** Turns per budget, e.g. "829". */
export function formatTurns(n: number | null): string {
  return n === null || !Number.isFinite(n) ? '—' : turnsFmt.format(n);
}

/** Points per $1, e.g. "2,075". */
export function formatPoints(n: number | null): string {
  return n === null || !Number.isFinite(n) ? '—' : sigFmt.format(n);
}

/** AA index: integers as-is, otherwise one decimal. */
export function formatIndex(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** Context window, e.g. "131,072". */
export function formatContext(n: number | null): string {
  return n === null || !Number.isFinite(n) ? '—' : intFmt.format(n);
}

const totalSigFmt = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 });
const totalWholeFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Total cost across turns, e.g. "$0.0042", "$25.80", "$1,150". */
export function formatTotal(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  if (n === 0) return '$0';
  if (n < 0.1) return `$${totalSigFmt.format(n)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${totalWholeFmt.format(n)}`;
}