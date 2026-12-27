/**
 * Pareto frontier per the MVE-02 spec:
 * "sort by turn cost asc, keep a point only if its index is strictly greater
 *  than every cheaper point". Cheaper means strictly lower turn cost.
 *
 * Implemented literally (O(n²), n ≤ ~80) so the behaviour on equal costs is
 * exactly the spec's: a point is dropped only when some *strictly cheaper*
 * point has an index ≥ its own.
 */
export interface FrontierPoint {
  id: string;
  name: string;
  aaIndex: number;
  turnCost: number;
}

export function paretoFrontier(points: FrontierPoint[]): FrontierPoint[] {
  const kept = points.filter((p) =>
    points.every((q) => q.turnCost >= p.turnCost || p.aaIndex > q.aaIndex),
  );
  return kept.sort((a, b) => a.turnCost - b.turnCost);
}