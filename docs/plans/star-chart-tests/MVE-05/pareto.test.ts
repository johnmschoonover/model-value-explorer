import { describe, expect, it } from 'vitest';
import { paretoFrontier, type FrontierPoint } from './pareto';

function pt(id: string, turnCost: number, aaIndex: number): FrontierPoint {
  return { id, name: id, aaIndex, turnCost };
}

describe('paretoFrontier', () => {
  it('empty input → empty frontier', () => {
    expect(paretoFrontier([])).toEqual([]);
  });

  it('single point is always kept', () => {
    expect(paretoFrontier([pt('a', 1, 10)])).toEqual([pt('a', 1, 10)]);
  });

  it('drops points dominated by a cheaper, stronger point', () => {
    const a = pt('a', 1, 10);
    const b = pt('b', 2, 20);
    const c = pt('c', 3, 15); // dominated: b is cheaper AND stronger
    expect(paretoFrontier([a, b, c])).toEqual([a, b]);
  });

  it('keeps an expensive point when no cheaper point beats its index', () => {
    const cheap = pt('cheap', 1, 10);
    const pricey = pt('pricey', 10, 90);
    expect(paretoFrontier([cheap, pricey])).toEqual([cheap, pricey]);
  });

  it('strictly-greater rule: equal index at higher cost is dropped', () => {
    const a = pt('a', 1, 10);
    const b = pt('b', 1.5, 10); // not *strictly* greater than a
    expect(paretoFrontier([a, b])).toEqual([a]);
  });

  it('at equal cost only the higher score is kept', () => {
    const a = pt('a', 1, 10);
    const b = pt('b', 1, 20);
    expect(paretoFrontier([a, b])).toEqual([b]);
    expect(paretoFrontier([b, a])).toEqual([b]);
  });

  it('exact twins (same cost, same score) are both kept', () => {
    const a = pt('a', 1, 10);
    const b = pt('b', 1, 10);
    expect(paretoFrontier([a, b]).map((p) => p.id).sort()).toEqual(['a', 'b']);
  });

  it('result is ordered by turn cost ascending (for line drawing)', () => {
    const points = [pt('mid', 2, 30), pt('low', 1, 10), pt('high', 5, 40)];
    expect(paretoFrontier(points).map((p) => p.id)).toEqual(['low', 'mid', 'high']);
  });

  it('input array is not mutated', () => {
    const points = [pt('mid', 2, 30), pt('low', 1, 10)];
    const snapshot = points.map((p) => p.id);
    paretoFrontier(points);
    expect(points.map((p) => p.id)).toEqual(snapshot);
  });
});