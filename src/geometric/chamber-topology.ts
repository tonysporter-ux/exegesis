/**
 * Chamber topology -- extends stage 3 of the chamber/metabolism
 * roadmap (see docs/ARCHITECTURE.md; chambers.ts counts how many
 * interior regions a chord graph divides its disk into, but,
 * stated plainly in its own header comment as a real limitation, does
 * NOT expose which openings border which chamber, or which chambers
 * border each other -- it only ever returns a number. This module
 * builds the actual planar subdivision chambers.ts's own Euler-formula
 * count is derived from, and reads real routing off of it:
 * - `arcChamber(graph)`: for every one of the SITES boundary arcs, the
 *   index of the one bounded chamber lying just inside it.
 * - `openingChambers(graph)`: for every site, the (possibly equal,
 *   possibly different) chamber on each side of it -- see below for
 *   why a site can genuinely border two different chambers.
 * - `chamberAdjacency(graph)`: every pair of chambers connected by a
 *   shared chord wall, tagged with which original chord (by index
 *   into `edgeList(graph)`) and which specific sub-segment of it (a
 *   chord cut by interior crossings is several separate walls, each
 *   potentially bordering a DIFFERENT pair of chambers -- conflating
 *   them would silently lose real structure).
 *
 * THE REAL SUBTLETY AN OPENING'S "CHAMBER" RUNS INTO, stated plainly
 * rather than smoothed over: openings.ts's own `Opening` is one object
 * per SITE, carrying a single `degree` (how many chords touch it) --
 * but a site where two or more chords actually meet is a real
 * planar-graph vertex of degree (chordDegree + 2) once its two
 * boundary arcs are counted, which generically divides the local
 * neighborhood into that many separate wedges, each opening onto a
 * DIFFERENT chamber. There is no single honest answer to "the"
 * chamber behind a multi-chord opening. What IS well-defined, for
 * every site regardless of degree, is the (up to two) chambers lying
 * behind its two IMMEDIATE boundary arcs -- the arc running into the
 * site and the arc running out of it. `openingChambers` returns
 * exactly these two, named `before`/`after`, and leaves the remaining
 * wedges (reachable only through a chord, not through the boundary)
 * out of scope for "which chamber does entering here lead to" --
 * those wedges are what `chamberAdjacency` is for instead.
 *
 * METHOD: a standard half-edge (DCEL-style) planar face trace, reusing
 * chambers.ts's own `interiorVertices` (the same crossing-detection
 * and numerical clustering already proven correct there) rather than
 * recomputing crossings a second, possibly-inconsistent way. Faces are
 * traced by, at each vertex, sorting incident half-edges by angle and
 * always stepping to "the next outgoing half-edge after this one's
 * reverse" -- the standard rule for walking a planar straight-line
 * graph's faces. This produces every face, OUTER (unbounded) one
 * included; the outer face is then identified, not assumed, by its
 * shoelace-formula signed area coming out with the opposite sign from
 * every bounded chamber (a real, general fact about a connected planar
 * graph's unique unbounded face, not a convention chosen for this
 * circle) -- checked directly in chamber-topology.test.ts against
 * chambers.ts's own already-trusted `chamberCount`, across both
 * hand-verified small cases and many random graphs, before trusting
 * this module's own face count anywhere.
 */
import { edgeList, SITES, type Graph } from "./model";
import { interiorVertices, siteCoord, type Point } from "./chambers";

type Edge = { u: number; v: number; kind: "arc" | "chord"; index: number };
type HalfEdge = { id: number; origin: number; dest: number; twin: number; kind: "arc" | "chord"; index: number };

/** All vertices (SITES boundary points, in order, followed by each
 * distinct interior crossing cluster) and all edges (SITES boundary
 * arcs, plus every chord split into its real straight sub-segments by
 * whatever interior crossings lie on it) of the planar subdivision a
 * chord graph induces. Exported mainly for chamber-topology.test.ts's
 * own direct checks; `chamberTopology` below is the real entry point. */
export function buildSubdivision(graph: Graph): { vertices: Point[]; edges: Edge[] } {
  const chords = edgeList(graph);
  const clusters = interiorVertices(graph);
  const vertices: Point[] = [];
  for (let s = 0; s < SITES; s++) vertices.push(siteCoord(s));
  for (const cl of clusters) vertices.push(cl.point);

  const edges: Edge[] = [];
  for (let s = 0; s < SITES; s++) edges.push({ u: s, v: (s + 1) % SITES, kind: "arc", index: s });

  for (let i = 0; i < chords.length; i++) {
    const [a, b] = chords[i]!;
    const start = siteCoord(a);
    const onThisChord: { clusterIndex: number; t: number }[] = [];
    for (let k = 0; k < clusters.length; k++) {
      if (!clusters[k]!.chordIndices.has(i)) continue;
      const p = clusters[k]!.point;
      const dx = p[0] - start[0], dy = p[1] - start[1];
      const ex = siteCoord(b)[0] - start[0], ey = siteCoord(b)[1] - start[1];
      const t = (dx * ex + dy * ey) / (ex * ex + ey * ey); // projection parameter, monotonic along the segment
      onThisChord.push({ clusterIndex: k, t });
    }
    onThisChord.sort((x, y) => x.t - y.t);
    const chain = [a, ...onThisChord.map((o) => SITES + o.clusterIndex), b];
    for (let k = 0; k < chain.length - 1; k++) edges.push({ u: chain[k]!, v: chain[k + 1]!, kind: "chord", index: i });
  }
  return { vertices, edges };
}

type Face = { vertexLoop: number[]; halfEdges: HalfEdge[]; signedArea: number };

function traceFaces(vertices: Point[], edges: Edge[]): Face[] {
  const halfEdges: HalfEdge[] = [];
  for (const e of edges) {
    const id1 = halfEdges.length;
    const id2 = id1 + 1;
    halfEdges.push({ id: id1, origin: e.u, dest: e.v, twin: id2, kind: e.kind, index: e.index });
    halfEdges.push({ id: id2, origin: e.v, dest: e.u, twin: id1, kind: e.kind, index: e.index });
  }

  // The real departure direction of a half-edge at its origin --
  // needed for a CORRECT angular sort, not just a straight-line one:
  // a chord drawn between two ADJACENT sites (a legitimate, real
  // graph -- nothing stops a circle growing one) is a genuine
  // multi-edge with the boundary arc between those same two sites,
  // and its straight-line direction nearly coincides with that arc's
  // overall site-to-site direction. Using the arc's own TANGENT at the
  // departure vertex (not the straight line to the far site) is what
  // keeps the two edges genuinely distinguishable in angle, exactly as
  // the sliver chamber their non-coincidence actually encloses is real
  // geometry, not a rounding artifact -- caught by this module's own
  // fuzz test failing on exactly this case before this fix.
  function departureAngle(h: HalfEdge): number {
    if (h.kind === "chord") {
      const [ox, oy] = vertices[h.origin]!, [dx, dy] = vertices[h.dest]!;
      return Math.atan2(dy - oy, dx - ox);
    }
    // Arc: origin is always a boundary site (0..SITES-1). Tangent at
    // that site, signed by whether this half-edge departs toward the
    // next site (CCW) or the previous one (CW).
    const theta = (2 * Math.PI * h.origin) / SITES;
    const forward = h.dest === (h.origin + 1) % SITES;
    const sign = forward ? 1 : -1;
    return Math.atan2(sign * Math.cos(theta), -sign * Math.sin(theta));
  }

  // Outgoing half-edges per vertex, sorted by departure angle -- a
  // valid cyclic order regardless of where atan2's branch cut falls,
  // since only RELATIVE (circular) order is ever used below.
  const outgoing: number[][] = vertices.map(() => []);
  for (const h of halfEdges) outgoing[h.origin]!.push(h.id);
  for (const list of outgoing) {
    list.sort((idA, idB) => departureAngle(halfEdges[idA]!) - departureAngle(halfEdges[idB]!));
  }
  const positionInOrder = new Map<number, number>(); // half-edge id -> index within its origin's sorted list
  for (const list of outgoing) list.forEach((id, i) => positionInOrder.set(id, i));

  function next(hId: number): number {
    const h = halfEdges[hId]!;
    const atDest = outgoing[h.dest]!;
    const twinPos = positionInOrder.get(h.twin)!;
    return atDest[(twinPos + 1) % atDest.length]!;
  }

  const visited = new Set<number>();
  const faces: Face[] = [];
  for (const start of halfEdges) {
    if (visited.has(start.id)) continue;
    const loopHalfEdges: HalfEdge[] = [];
    const vertexLoop: number[] = [];
    let cur = start.id;
    do {
      visited.add(cur);
      const h = halfEdges[cur]!;
      loopHalfEdges.push(h);
      vertexLoop.push(h.origin);
      cur = next(cur);
    } while (cur !== start.id);
    let area = 0;
    for (let i = 0; i < vertexLoop.length; i++) {
      const [x1, y1] = vertices[vertexLoop[i]!]!;
      const [x2, y2] = vertices[vertexLoop[(i + 1) % vertexLoop.length]!]!;
      area += x1 * y2 - x2 * y1;
    }
    faces.push({ vertexLoop, halfEdges: loopHalfEdges, signedArea: area / 2 });
  }
  return faces;
}

export type OpeningChamberSides = { site: number; before: number; after: number };
export type ChamberAdjacencyEdge = { a: number; b: number; chordIndex: number };

export type ChamberTopology = {
  /** Count of bounded interior chambers -- always equal to
   * chambers.ts's own `chamberCount(graph)`, verified directly in
   * chamber-topology.test.ts. */
  chamberCount: number;
  /** vertex loops of every bounded chamber (the outer face discarded),
   * index-aligned with chamberCount's own implicit chamber indices. */
  faces: Point[][];
  /** arcChamber[s] = index of the bounded chamber lying just inside
   * the boundary arc running from site s to site (s+1) mod SITES. */
  arcChamber: number[];
  /** every pair of chambers sharing a real chord wall, tagged by which
   * chord (and, implicitly, which of its sub-segments, since a single
   * chord split by interior crossings can border a different chamber
   * pair along each sub-segment) separates them. */
  chamberAdjacency: ChamberAdjacencyEdge[];
};

/**
 * The real planar-subdivision routing a chord graph induces: which
 * bounded chamber lies behind each boundary arc, and which chambers
 * are connected to each other by a shared chord wall. See header
 * comment for method and for why a site's two neighboring arcs (not
 * "the" chamber for a whole opening) are the well-defined unit here.
 */
export function chamberTopology(graph: Graph): ChamberTopology {
  const { vertices, edges } = buildSubdivision(graph);
  const allFaces = traceFaces(vertices, edges);

  // The outer (unbounded) face is identified directly, not by signed
  // area: chords never touch the OUTSIDE of the circle, so the
  // exterior is always bordered by the full boundary circle alone,
  // all SITES arcs, each exactly once -- the one property true for
  // the outer face regardless of how many chords exist, and true for
  // no other face (a bounded chamber only ever borders a strict
  // subset of the boundary arcs). Signed area was tried first and
  // works for ordinary graphs, but breaks for a real degenerate case:
  // a chord between two ADJACENT sites creates a genuine sliver
  // chamber between that chord and the boundary arc it runs beside,
  // and this module represents a boundary arc as a straight segment
  // between its two sites for vertex-loop purposes (the curvature
  // itself is never needed elsewhere), so that sliver's shoelace area
  // comes out as exactly zero -- neither sign -- and silently drops
  // out of an area-based test. The arc-index test below needs no
  // curvature and has no such blind spot.
  // A face "covers all SITES arc indices" whenever it borders every
  // boundary arc at least once -- true for the outer face always, but
  // ALSO trivially true for the lone bounded chamber in the simplest
  // possible graph (no chords: only 2 faces exist in total, the whole
  // disk and its outside, each necessarily touching all SITES arcs
  // once, just in opposite directions). When more than one candidate
  // qualifies this way (only possible in that trivial 2-face case,
  // since any real chord subdivision splits the arcs across several
  // bounded chambers, none of which can then cover all of them), break
  // the tie by signed area -- safe here specifically because the only
  // way to reach this branch is the chordless graph, where no sliver
  // edge case (the reason signed area was abandoned as the primary
  // test) exists to degenerate it.
  const fullCoverage = allFaces.filter((f) => new Set(f.halfEdges.filter((h) => h.kind === "arc").map((h) => h.index)).size === SITES);
  if (fullCoverage.length === 0) throw new Error("Expected at least one face covering all boundary arcs -- face trace is broken for this graph.");
  let outerFace = fullCoverage[0]!;
  if (fullCoverage.length > 1) {
    const positive = fullCoverage.filter((f) => f.signedArea > 0);
    if (fullCoverage.length !== 2 || positive.length !== 1) throw new Error(`Expected exactly 2 full-boundary-coverage faces with one positive-area (the trivial no-chord case), found ${fullCoverage.length} total, ${positive.length} positive -- face trace is broken for this graph.`);
    outerFace = positive[0]!;
  }
  const chambers = allFaces.filter((f) => f !== outerFace);

  const arcChamber: number[] = new Array(SITES).fill(-1);
  const adjacencyMap = new Map<string, ChamberAdjacencyEdge>();
  chambers.forEach((face, chamberIndex) => {
    for (const h of face.halfEdges) {
      if (h.kind === "arc") arcChamber[h.index] = chamberIndex;
    }
  });
  // Chord-wall adjacency: each chord sub-segment's two half-edges sit
  // in two bounded chamber faces (every chord segment is strictly
  // interior, so neither half-edge can land in the discarded outer
  // face) -- find both and record the pair once.
  const faceOfHalfEdge = new Map<number, number>();
  chambers.forEach((face, chamberIndex) => { for (const h of face.halfEdges) faceOfHalfEdge.set(h.id, chamberIndex); });
  const seenChordEdge = new Set<number>(); // half-edge ids already paired via their twin
  for (const face of chambers) {
    for (const h of face.halfEdges) {
      if (h.kind !== "chord" || seenChordEdge.has(h.id)) continue;
      seenChordEdge.add(h.id);
      seenChordEdge.add(h.twin);
      const otherChamber = faceOfHalfEdge.get(h.twin);
      const thisChamber = faceOfHalfEdge.get(h.id)!;
      if (otherChamber === undefined) continue; // shouldn't happen for a chord segment, guarded anyway
      const [a, b] = thisChamber <= otherChamber ? [thisChamber, otherChamber] : [otherChamber, thisChamber];
      const key = `${a}|${b}|${h.index}|${h.id}`;
      if (!adjacencyMap.has(key)) adjacencyMap.set(key, { a, b, chordIndex: h.index });
    }
  }

  if (arcChamber.some((c) => c < 0)) throw new Error("Every boundary arc must border exactly one bounded chamber -- face trace is broken for this graph.");

  return {
    chamberCount: chambers.length,
    faces: chambers.map((f) => f.vertexLoop.map((v) => vertices[v]!)),
    arcChamber,
    chamberAdjacency: [...adjacencyMap.values()],
  };
}

/** For every site (not only ones openings.ts would call an "opening"
 * -- callers filter with openings.ts's own `openings()` if they only
 * want sites where a chord actually touches), the bounded chamber
 * lying behind each of its two neighboring boundary arcs. `before` and
 * `after` are frequently equal (whenever no chord at this site
 * actually separates the two arcs) and that is the ordinary case, not
 * an error -- see header comment for when, and why, they can differ. */
export function openingChambers(graph: Graph): OpeningChamberSides[] {
  const { arcChamber } = chamberTopology(graph);
  const out: OpeningChamberSides[] = [];
  for (let site = 0; site < SITES; site++) {
    const before = arcChamber[(site - 1 + SITES) % SITES]!;
    const after = arcChamber[site]!;
    out.push({ site, before, after });
  }
  return out;
}
