/** Snapping: find the nearest target within tolerance (document pixels). */
export interface SnapTargets {
  guides: number[];
  gridSize?: number;
  edges: number[];
}

export function snapValue(v: number, t: SnapTargets, tolerance: number): { value: number; snapped: boolean } {
  let best = v, bestD = tolerance + 1e-9, snapped = false;
  const consider = (c: number) => {
    const d = Math.abs(c - v);
    if (d <= bestD) { bestD = d; best = c; snapped = true; }
  };
  t.guides.forEach(consider);
  t.edges.forEach(consider);
  if (t.gridSize && t.gridSize > 0) consider(Math.round(v / t.gridSize) * t.gridSize);
  return { value: best, snapped };
}
