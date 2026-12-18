/**
 * A small, real geometry utility for rendering accreted planets as
 * genuinely irregular shapes (oblong, elongated, lumpy) rather than a
 * scatter of same-size dots or one uniform circle -- requested
 * directly after the dot-cluster rendering read as "not irregular
 * enough". The irregularity comes from real data (each accreted
 * sub-particle's actual position and radius at the moment it joined),
 * not from randomizing a silhouette after the fact: a body formed from
 * a chain of particles that happened to collide along a line produces
 * a real elongated/oblong hull; one formed from a tight clump produces
 * a rounder one.
 *
 * `ringPointsForShape` expands every accreted sub-particle into a ring
 * of points around its own circle (not just its center), so the
 * resulting hull wraps around the actual circles rather than just
 * connecting their centers, which would cut into the particles at the
 * edges of the cluster.
 */

export interface Point { readonly x: number; readonly y: number }

/** Andrew's monotone chain algorithm. O(n log n), pure, no external
 * dependency. Returns points in counclockwise order; collinear points
 * on the hull are dropped. Input order does not matter. */
export function convexHull(points: readonly Point[]): Point[] {
  const unique = dedupe(points);
  if (unique.length < 3) return unique.slice();
  const sorted = [...unique].sort((a, b) => a.x - b.x || a.y - b.y);

  const cross = (o: Point, a: Point, b: Point): number =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function dedupe(points: readonly Point[]): Point[] {
  const seen = new Set<string>();
  const out: Point[] = [];
  for (const p of points) {
    const key = `${p.x},${p.y}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}

/** Expands each (center, radius) sub-particle into `segments` points
 * evenly spaced around its circle, in absolute coordinates. Feeding
 * the union of every sub-particle's ring into convexHull produces a
 * hull that wraps around the actual accreted circles, not just their
 * centers. */
export function ringPointsForShape(
  points: readonly { readonly x: number; readonly y: number; readonly radius: number }[],
  segments = 8,
): Point[] {
  // A single, unmerged body still gets a real ring here, so it renders
  // via the exact same hull path as a merged body (a circle is just
  // the hull of one ring), not a special-cased shape.
  const out: Point[] = [];
  for (const p of points) {
    for (let s = 0; s < segments; s++) {
      const angle = (2 * Math.PI * s) / segments;
      out.push({ x: p.x + p.radius * Math.cos(angle), y: p.y + p.radius * Math.sin(angle) });
    }
  }
  return out;
}
