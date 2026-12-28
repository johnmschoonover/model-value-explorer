export interface Scale {
  domain: [number, number];
  toPx(value: number): number;
  toValue(px: number): number;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LabelInput {
  id: string;
  text: string;
  x: number;
  y: number;
  r: number;
  priority: number;
  charWidth: number;
}

export interface PlacedLabel {
  id: string;
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  box: Box;
}

const ASCENT = 13;
const DESCENT = 4;
const GAP = 5;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Linear map between domain and range; either may run backwards. Values and pixels outside pin to the nearest end. */
export function linearScale(domain: [number, number], range: [number, number]): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0;
  return {
    domain,
    toPx(value: number): number {
      const v = clamp(value, Math.min(d0, d1), Math.max(d0, d1));
      return r0 + ((v - d0) / span) * (r1 - r0);
    },
    toValue(px: number): number {
      const p = clamp(px, Math.min(r0, r1), Math.max(r0, r1));
      return d0 + ((p - r0) / (r1 - r0)) * span;
    },
  };
}

/** Log map between domain and range. Zero and negative values pin to the low end, never NaN. */
export function logScale(domain: [number, number], range: [number, number]): Scale {
  const lo = Math.min(domain[0], domain[1]);
  const hi = Math.max(domain[0], domain[1]);
  const [r0, r1] = range;
  // A non-positive low end gets a tiny positive floor so every log stays finite.
  const logLo = Math.log(Math.max(lo, Number.MIN_VALUE));
  const logHi = Math.log(Math.max(hi, Number.MIN_VALUE));
  const logSpan = logHi - logLo;
  return {
    domain,
    toPx(value: number): number {
      const v = clamp(value, lo, hi);
      if (v <= 0) return r0;
      return r0 + ((Math.log(v) - logLo) / logSpan) * (r1 - r0);
    },
    toValue(px: number): number {
      const p = clamp(px, Math.min(r0, r1), Math.max(r0, r1));
      return Math.exp(logLo + ((p - r0) / (r1 - r0)) * logSpan);
    },
  };
}

/** Lowest cost divided by 1.4 to highest cost times 1.4; [1, 100] with no costs. */
export function costDomain(totals: number[]): [number, number] {
  if (totals.length === 0) return [1, 100];
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const t of totals) {
    if (t < lo) lo = t;
    if (t > hi) hi = t;
  }
  return [lo / 1.4, hi * 1.4];
}

/** 1, 2 and 5 times powers of ten inside the domain, thinned so kept ticks sit minGapPx apart. */
export function costTicks(scale: Scale, minGapPx: number): number[] {
  const lo = Math.min(scale.domain[0], scale.domain[1]);
  const hi = Math.max(scale.domain[0], scale.domain[1]);
  const candidates: { value: number; px: number }[] = [];
  const firstExp = lo > 0 ? Math.floor(Math.log10(lo)) - 1 : -1;
  const lastExp = Math.ceil(Math.log10(hi)) + 1;
  for (let e = firstExp; e <= lastExp; e++) {
    for (const mantissa of [1, 2, 5]) {
      // String exponents keep 5e-1 exactly 0.5, unlike 5 * 0.1.
      const value = Number(`${mantissa}e${e}`);
      if (value >= lo && value <= hi) candidates.push({ value, px: scale.toPx(value) });
    }
  }
  candidates.sort((a, b) => a.px - b.px);
  const kept: number[] = [];
  let last: { value: number; px: number } | null = null;
  for (const c of candidates) {
    if (last === null || Math.abs(c.px - last.px) >= minGapPx) {
      kept.push(c.value);
      last = c;
    }
  }
  return kept;
}

/** 70, or the highest score rounded up to the next ten when that is more. */
export function scoreMax(scores: number[]): number {
  if (scores.length === 0) return 70;
  let top = scores[0];
  for (const s of scores) if (s > top) top = s;
  return Math.max(70, Math.ceil(top / 10) * 10);
}

function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

function spotBox(anchor: PlacedLabel['anchor'], x: number, y: number, width: number): Box {
  let x0 = x;
  if (anchor === 'middle') x0 = x - width / 2;
  else if (anchor === 'end') x0 = x - width;
  return { x0, y0: y - ASCENT, x1: x0 + width, y1: y + DESCENT };
}

/**
 * Greedy placement: highest priority first, ties in input order. Each label takes
 * the first of right, left, above, upper right, upper left, lower right and below
 * that stays inside bounds, clear of obstacles, placed labels and every point's
 * 2r square. A label that fits nowhere is left out. x, y and anchor feed an SVG
 * <text>, with y the baseline.
 */
export function placeLabels(items: LabelInput[], bounds: Box, obstacles: Box[]): PlacedLabel[] {
  const dots: Box[] = items.map((i) => ({
    x0: i.x - i.r,
    y0: i.y - i.r,
    x1: i.x + i.r,
    y1: i.y + i.r,
  }));
  const taken: Box[] = [...obstacles, ...dots];
  const placed: PlacedLabel[] = [];
  const order = [...items].sort((a, b) => b.priority - a.priority);
  for (const item of order) {
    const width = item.text.length * item.charWidth;
    const reach = item.r + GAP;
    const midY = item.y + (ASCENT - DESCENT) / 2;
    const upY = item.y - reach - DESCENT;
    const downY = item.y + reach + ASCENT;
    const spots: { x: number; y: number; anchor: PlacedLabel['anchor'] }[] = [
      { x: item.x + reach, y: midY, anchor: 'start' },
      { x: item.x - reach, y: midY, anchor: 'end' },
      { x: item.x, y: upY, anchor: 'middle' },
      { x: item.x + reach, y: upY, anchor: 'start' },
      { x: item.x - reach, y: upY, anchor: 'end' },
      { x: item.x + reach, y: downY, anchor: 'start' },
      { x: item.x, y: downY, anchor: 'middle' },
    ];
    for (const spot of spots) {
      const box = spotBox(spot.anchor, spot.x, spot.y, width);
      const inside =
        box.x0 >= bounds.x0 && box.x1 <= bounds.x1 && box.y0 >= bounds.y0 && box.y1 <= bounds.y1;
      if (
        inside &&
        taken.every((t) => !overlaps(box, t)) &&
        placed.every((p) => !overlaps(box, p.box))
      ) {
        placed.push({ id: item.id, x: spot.x, y: spot.y, anchor: spot.anchor, box });
        break;
      }
    }
  }
  return placed;
}