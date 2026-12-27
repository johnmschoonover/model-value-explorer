export interface TwinKeyed {
  id: string;
  turnCost: number;
  aaIndex: number;
}

function twinKey(p: TwinKeyed): string {
  return `${p.id}\u0000${p.turnCost}\u0000${p.aaIndex}`;
}

/**
 * For each point of each series, how many LATER series hold a point with the same
 * id, turnCost and aaIndex. Walks series from last to first so each lookup is O(1).
 */
export function laterTwinCounts(seriesPoints: readonly (readonly TwinKeyed[])[]): number[][] {
  const laterSeriesWith = new Map<string, number>();
  const counts: number[][] = new Array(seriesPoints.length);
  for (let i = seriesPoints.length - 1; i >= 0; i--) {
    const points = seriesPoints[i];
    counts[i] = points.map((p) => laterSeriesWith.get(twinKey(p)) ?? 0);
    for (const key of new Set(points.map(twinKey))) {
      laterSeriesWith.set(key, (laterSeriesWith.get(key) ?? 0) + 1);
    }
  }
  return counts;
}
