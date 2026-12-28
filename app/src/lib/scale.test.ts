import { describe, expect, it } from 'vitest';
import { totalCost, turnCost } from './calc';
import { scoredModels } from './data';
import { shortName } from './names';
import { costDomain, costTicks, linearScale, logScale, placeLabels, scoreMax, type Box, type LabelInput } from './scale';
import { PROVIDERS } from './types';

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

describe('logScale', () => {
  const s = logScale([0.1, 1_000], [50, 850]);

  it('maps the ends and equal ratios to equal distances', () => {
    expect(s.toPx(0.1)).toBeCloseTo(50, 6);
    expect(s.toPx(1_000)).toBeCloseTo(850, 6);
    expect(s.toPx(10) - s.toPx(1)).toBeCloseTo(s.toPx(100) - s.toPx(10), 6);
  });

  it('toValue reverses toPx', () => {
    for (const v of [0.1, 0.92, 25.8, 40, 999]) expect(s.toValue(s.toPx(v))).toBeCloseTo(v, 6);
  });

  it('pins values and pixels outside the range to the nearest end', () => {
    expect(s.toPx(1e9)).toBeCloseTo(850, 6);
    expect(s.toPx(0)).toBeCloseTo(50, 6);
    expect(s.toValue(-500)).toBeCloseTo(0.1, 6);
    expect(s.toValue(5_000)).toBeCloseTo(1_000, 6);
  });
});

describe('linearScale', () => {
  it('works upside down, for a vertical axis, and pins to the ends', () => {
    const s = linearScale([0, 70], [700, 0]);
    expect(s.toPx(0)).toBe(700);
    expect(s.toPx(35)).toBe(350);
    expect(s.toValue(350)).toBe(35);
    expect(s.toPx(90)).toBe(0);
    expect(s.toValue(900)).toBe(0);
  });
});

describe('costDomain', () => {
  it('leaves room on both sides', () => {
    const [lo, hi] = costDomain([0.5, 25, 114]);
    expect(lo).toBeLessThan(0.5);
    expect(lo).toBeGreaterThan(0.25);
    expect(hi).toBeGreaterThan(114);
    expect(hi).toBeLessThan(228);
  });

  it('copes with one cost, and with none', () => {
    const [lo, hi] = costDomain([10]);
    expect(lo).toBeLessThan(10);
    expect(hi).toBeGreaterThan(10);
    expect(costDomain([])).toEqual([1, 100]);
  });
});

describe('costTicks', () => {
  it('uses 1, 2 and 5 steps inside the range', () => {
    expect(costTicks(logScale([0.4, 150], [0, 1_200]), 60)).toEqual([0.5, 1, 2, 5, 10, 20, 50, 100]);
  });

  it('thins out rather than crowding a narrow chart', () => {
    const s = logScale([0.4, 150], [0, 280]);
    const ticks = costTicks(s, 60);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < ticks.length; i++) expect(s.toPx(ticks[i]) - s.toPx(ticks[i - 1])).toBeGreaterThanOrEqual(60);
  });
});

describe('scoreMax', () => {
  it('is 70, growing in tens', () => {
    expect(scoreMax([])).toBe(70);
    expect(scoreMax([65.2])).toBe(70);
    expect(scoreMax([70])).toBe(70);
    expect(scoreMax([70.1])).toBe(80);
  });
});

describe('placeLabels', () => {
  const bounds: Box = { x0: 0, y0: 0, x1: 400, y1: 300 };
  const item = (id: string, x: number, y: number, priority = 0): LabelInput => ({
    id, x, y, r: 5, text: 'Model name', charWidth: 7, priority,
  });

  it('labels a lone point beside it, clear of the point', () => {
    const [label] = placeLabels([item('a', 200, 150)], bounds, []);
    expect(label.id).toBe('a');
    expect(overlaps(label.box, { x0: 195, y0: 145, x1: 205, y1: 155 })).toBe(false);
  });

  it('uses the other side near an edge', () => {
    const [label] = placeLabels([item('a', 395, 150)], bounds, []);
    expect(label.box.x1).toBeLessThanOrEqual(400);
  });

  it('when only one fits, the higher priority wins whatever the order', () => {
    const tight: Box = { x0: 180, y0: 138, x1: 290, y1: 162 };
    const items = [item('low', 200, 150, 1), item('high', 200, 150, 9)];
    expect(placeLabels(items, tight, []).map((l) => l.id)).toEqual(['high']);
    expect(placeLabels([...items].reverse(), tight, []).map((l) => l.id)).toEqual(['high']);
  });

  it('keeps clear of obstacles such as the limit lines', () => {
    const line: Box = { x0: 210, y0: 0, x1: 214, y1: 300 };
    for (const l of placeLabels([item('a', 200, 150)], bounds, [line])) expect(overlaps(l.box, line)).toBe(false);
  });

  it.each([320, 700, 1_100])('real models at %d px: no overlaps, nothing outside', (width) => {
    const inputs = { budget: 40, turns: 1_000, inputTokens: 30_000, cacheHitPct: 80, outputTokens: 2_000 };
    const priced = scoredModels.map((model) => {
      const costs = PROVIDERS.map((p) => turnCost(model.provider_pricing?.[p], inputs)).filter((c) => c !== null);
      return { model, total: totalCost(Math.min(...costs), inputs.turns)! };
    });
    const x = logScale(costDomain(priced.map((p) => p.total)), [50, width - 20]);
    const y = linearScale([0, 70], [560, 30]);
    const items = priced.map((p) => ({
      id: p.model.id, text: shortName(p.model), charWidth: 7.5, r: 6,
      x: x.toPx(p.total), y: y.toPx(p.model.aa_index!), priority: p.model.aa_index!,
    }));
    const area: Box = { x0: 50, y0: 16, x1: width, y1: 560 };
    const labels = placeLabels(items, area, []);
    expect(labels.length).toBeGreaterThanOrEqual(5);
    const dots = items.map((i) => ({ x0: i.x - i.r, y0: i.y - i.r, x1: i.x + i.r, y1: i.y + i.r }));
    labels.forEach((a, i) => {
      expect(a.box.x0).toBeGreaterThanOrEqual(area.x0);
      expect(a.box.x1).toBeLessThanOrEqual(area.x1);
      expect(a.box.y0).toBeGreaterThanOrEqual(area.y0);
      expect(a.box.y1).toBeLessThanOrEqual(area.y1);
      for (const b of labels.slice(i + 1)) expect(overlaps(a.box, b.box)).toBe(false);
      for (const d of dots) expect(overlaps(a.box, d)).toBe(false);
    });
  });
});
