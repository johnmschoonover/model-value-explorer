/**
 * Pareto frontier: drop point p when some other point q costs no more,
 * scores no less, and is strictly better on at least one of the two.
 * Exact twins (same cost, same score) are both kept. Implemented literally
 * (O(n²), n ≤ ~80); the result is a new array sorted by turn cost ascending.
 */
export interface FrontierPoint {
  id: string;
  name: string;
  aaIndex: number;
  turnCost: number;
}

export function paretoFrontier(points: FrontierPoint[]): FrontierPoint[] {
  const kept = points.filter(
    (p) =>
      !points.some(
        (q) =>
          q !== p &&
          q.turnCost <= p.turnCost &&
          q.aaIndex >= p.aaIndex &&
          (q.turnCost < p.turnCost || q.aaIndex > p.aaIndex),
      ),
  );
  return kept.sort((a, b) => a.turnCost - b.turnCost);
}