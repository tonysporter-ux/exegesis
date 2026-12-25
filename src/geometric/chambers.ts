/**
 * Chambers -- stage 3 of the chamber/metabolism roadmap (see
 * docs/ARCHITECTURE.md; stage 1 was ambient field regeneration, stage
 * 2 was openings/chambers.ts's sibling module `./openings`). Counts
 * how many interior regions a circle's own chord graph divides its
 * disk into -- per the user's own description, "if the cell has one
 * line bisecting it then it is split into two chambers."
 *
 * This is NOT an invented convention the way openings.ts's degree ->
 * kind mapping is -- chamber count is real planar geometry, provably
 * correct for any chord graph, not a judgment call. Does not touch
 * model.ts, chemical-field.ts, or openings.ts, and is not wired into
 * the Chemical Field Lab's tick loop yet, same incremental discipline
 * as every other stage.
 *
 * THE SUBTLETY THAT MADE THIS WORTH GETTING RIGHT RATHER THAN
 * ASSUMING: the naive formula for regions cut by chords in a disk --
 * `1 + (number of chords) + (number of crossing PAIRS)` -- silently
 * assumes no three chords ever meet at exactly the same interior
 * point ("general position"). That assumption is false for this
 * circle's own geometry: chemical-field.ts's RECEPTOR_PAIRS are
 * explicitly diametric chords, and checked computationally before
 * writing this module (not assumed): for these 12 evenly-spaced
 * sites, ALL 6 possible diameters are concurrent at the exact center
 * simultaneously (a single point where 15 = C(6,2) pairwise crossings
 * coincide), and there are 108 further "accidental" concurrences
 * among non-diametric diagonals scattered elsewhere (points where 3
 * or 4 chords meet, not just 2) -- a real, if under-known, property
 * of regular even-sided polygons' diagonals, not a quirk of this
 * codebase. A naive crossing-pair count would overcount regions at
 * every one of these points (e.g. 3 chords genuinely concurrent at
 * one point make 6 regions, like a 6-slice pie; 3 chords pairwise
 * crossing at 3 DISTINCT nearby points instead would make 7). Since
 * the circles this whole roadmap cares about most are exactly the
 * ones holding multiple receptor chords, getting this degenerate case
 * right isn't an edge case to shrug off -- it's the central case.
 *
 * THE FIX: build the real planar graph (circle sites + every distinct
 * interior crossing point, clustering numerically-coincident crossings
 * into one shared vertex rather than counting them separately) and
 * read off the region count via Euler's formula (V - E + F = 2 for a
 * connected planar graph including the unbounded outer face; F - 1 is
 * then the number of regions actually inside the disk). This is exact
 * for any input, not an approximation, and was checked against the
 * known closed-form cases (0 chords -> 1 region, 1 chord -> 2, two
 * ordinary crossing chords -> 4, three genuinely concurrent diameters
 * -> 6 not 7) before being trusted -- see chambers.test.ts.
 */
import { edgeList, SITES, type Graph } from "./model";

/** Site positions on a unit circle, local to this module rather than
 * imported from view.ts (which is canvas/DOM-coupled, a rendering
 * concern, and per-circle-instance/screen-position dependent) or
 * duplicated from it (chord-crossing topology only depends on the
 * sites' RELATIVE angles, never on a circle's world position, scale,
 * or `rot`) -- same "redeclare rather than couple" precedent
 * chemical-field.ts's own header comment states for its FIELD_DIRS.
 * Exported so chamber-topology.ts (which needs real coordinates, not
 * just a count) can share this exact convention rather than
 * redefining it and risking the two modules disagreeing about where a
 * site actually sits. */
export function siteCoord(site: number): readonly [number, number] {
  const angle = (2 * Math.PI * site) / SITES;
  return [Math.cos(angle), Math.sin(angle)];
}

export type Point = readonly [number, number];

/** Where segments (a,b) and (c,d) cross in their OPEN interiors (never
 * at or past an endpoint), or null if they don't. Standard parametric
 * line intersection; t/u are held strictly inside (EPS, 1-EPS) so a
 * near-endpoint touch (which would mean the chords share, or nearly
 * share, a site -- already excluded by the caller skipping any chord
 * pair that shares an endpoint) is never mistaken for a true crossing. */
const PARAM_EPS = 1e-9;
function segmentCrossing(a: Point, b: Point, c: Point, d: Point): Point | null {
  const [ax, ay] = a, [bx, by] = b, [cx, cy] = c, [dx, dy] = d;
  const d1x = bx - ax, d1y = by - ay;
  const d2x = dx - cx, d2y = dy - cy;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-15) return null; // parallel (or identical) -- never happens for this site set, see header comment, but guarded anyway
  const t = ((cx - ax) * d2y - (cy - ay) * d2x) / denom;
  const u = ((cx - ax) * d1y - (cy - ay) * d1x) / denom;
  if (t <= PARAM_EPS || t >= 1 - PARAM_EPS || u <= PARAM_EPS || u >= 1 - PARAM_EPS) return null;
  return [ax + t * d1x, ay + t * d1y];
}

/** Two raw crossing points are "the same" interior vertex if within
 * this Euclidean distance. Checked computationally (not assumed) that
 * this cleanly separates true concurrences (coincident up to
 * floating-point noise from Math.cos/Math.sin, ~1e-14) from every
 * other, merely-nearby, genuinely-distinct crossing among these 12
 * sites' diagonals: clustering real pairwise crossings at this
 * epsilon produces clean, exactly-integer-sized clusters (15, 6, 6,
 * ...) matching C(k,2) for whole numbers of concurrent chords k,
 * never an ambiguous in-between count. */
const CLUSTER_EPS = 1e-6;

export type InteriorVertex = { point: Point; chordIndices: Set<number> };

/** Every distinct interior point where two or more of this graph's
 * chords genuinely cross, each tagged with the indices (into
 * `edgeList(graph)`) of every chord passing through it -- 2 for an
 * ordinary crossing, 3+ for a genuine concurrence (see header
 * comment). Shared by `chamberCount` below and by chamber-topology.ts,
 * which needs the same real interior vertices (not just their count)
 * to build the actual planar subdivision -- one crossing/clustering
 * computation, reused, rather than two modules each computing their
 * own and risking disagreement. */
export function interiorVertices(graph: Graph): InteriorVertex[] {
  const chords = edgeList(graph);

  // Every pairwise crossing among chords that don't share an endpoint
  // (chords sharing a site meet exactly there -- already a vertex,
  // not a new interior point).
  const rawCrossings: { point: Point; chordIndices: readonly [number, number] }[] = [];
  for (let i = 0; i < chords.length; i++) {
    for (let j = i + 1; j < chords.length; j++) {
      const [a1, b1] = chords[i]!, [a2, b2] = chords[j]!;
      if (a1 === a2 || a1 === b2 || b1 === a2 || b1 === b2) continue;
      const p = segmentCrossing(siteCoord(a1), siteCoord(b1), siteCoord(a2), siteCoord(b2));
      if (p) rawCrossings.push({ point: p, chordIndices: [i, j] });
    }
  }

  // Cluster numerically-coincident raw crossings into shared interior
  // vertices (greedy nearest-existing-cluster join -- fine at this
  // scale: at most C(MAX_CHORDS,2) raw points, a small fixed bound).
  const clusters: InteriorVertex[] = [];
  for (const { point, chordIndices } of rawCrossings) {
    const found = clusters.find((cl) => Math.hypot(cl.point[0] - point[0], cl.point[1] - point[1]) < CLUSTER_EPS);
    if (found) { found.chordIndices.add(chordIndices[0]); found.chordIndices.add(chordIndices[1]); }
    else clusters.push({ point, chordIndices: new Set(chordIndices) });
  }
  return clusters;
}

/**
 * The number of interior regions ("chambers") the circle's own chord
 * graph divides its disk into. A graph with no chords is 1 chamber
 * (the whole disk, undivided).
 */
export function chamberCount(graph: Graph): number {
  const chords = edgeList(graph);
  const clusters = interiorVertices(graph);

  // V: the SITES fixed boundary points (always present, chords or
  // not) plus one vertex per distinct interior crossing cluster.
  const V = SITES + clusters.length;

  // E: SITES boundary arcs (always present) plus, for every chord,
  // one segment per interior cluster-point lying on it, plus the
  // chord's own two end segments collapsing into (count + 1) pieces.
  let E = SITES;
  for (let i = 0; i < chords.length; i++) {
    const interiorPointsOnThisChord = clusters.filter((cl) => cl.chordIndices.has(i)).length;
    E += interiorPointsOnThisChord + 1;
  }

  // Euler's formula for a connected planar graph: V - E + F = 2,
  // where F counts every face including the one unbounded face
  // outside the whole circle. Subtract that one face to get the
  // count of regions actually inside the disk.
  const F = E - V + 2;
  return F - 1;
}
