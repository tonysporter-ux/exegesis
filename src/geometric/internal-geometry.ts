import { edgeList, SITES, type Graph } from "./model";

export type Point = { x: number; y: number };
export type Junction = { id: string; x: number; y: number; chords: [number, number][] };
export type StructuralLoad = { chordLength: number; junctions: number; maintenance: number; crowding: number; total: number };
const EPS = 1e-9;

export function perimeterPoint(site: number): Point {
  if (!Number.isInteger(site) || site < 0 || site >= SITES) throw new Error("Invalid perimeter site");
  const angle = 2 * Math.PI * site / SITES;
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

function cross(a: Point, b: Point): number { return a.x * b.y - a.y * b.x; }
function subtract(a: Point, b: Point): Point { return { x: a.x - b.x, y: a.y - b.y }; }

/** Proper interior intersection only. Endpoint touches and collinear overlaps are not junctions. */
export function segmentIntersection(a: Point, b: Point, c: Point, d: Point): Point | null {
  const r = subtract(b, a), s = subtract(d, c), denom = cross(r, s);
  if (Math.abs(denom) < EPS) return null;
  const delta = subtract(c, a), t = cross(delta, s) / denom, u = cross(delta, r) / denom;
  if (t <= EPS || t >= 1 - EPS || u <= EPS || u >= 1 - EPS) return null;
  return { x: a.x + t * r.x, y: a.y + t * r.y };
}

/** Geometric crossings are candidates only: they do NOT automatically connect chords. */
export function intersectionCandidates(graph: Graph): Junction[] {
  const edges = edgeList(graph);
  const found = new Map<string, Junction>();
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
    const [a, b] = edges[i]!, [c, d] = edges[j]!;
    if (a === c || a === d || b === c || b === d) continue;
    const p = segmentIntersection(perimeterPoint(a), perimeterPoint(b), perimeterPoint(c), perimeterPoint(d));
    if (!p) continue;
    const id = `${Math.round(p.x * 1e8)},${Math.round(p.y * 1e8)}`;
    const current = found.get(id);
    if (current) {
      if (!current.chords.some(([x, y]) => x === a && y === b)) current.chords.push([a, b]);
      if (!current.chords.some(([x, y]) => x === c && y === d)) current.chords.push([c, d]);
    } else found.set(id, { id, x: p.x, y: p.y, chords: [[a, b], [c, d]] });
  }
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Diagnostic load, not yet a debit or an imposed node cap. Coefficients are explicit model parameters. */
export function structuralLoad(graph: Graph, costPerLength = 1, costPerJunction = 1): StructuralLoad {
  if (![costPerLength, costPerJunction].every(v => Number.isFinite(v) && v >= 0)) throw new Error("Invalid load coefficient");
  const chordLength = edgeList(graph).reduce((sum, [a, b]) => {
    const p = perimeterPoint(a), q = perimeterPoint(b);
    return sum + Math.hypot(p.x - q.x, p.y - q.y);
  }, 0);
  const junctions = intersectionCandidates(graph).length;
  const maintenance = chordLength * costPerLength;
  const crowding = junctions * costPerJunction;
  return { chordLength, junctions, maintenance, crowding, total: maintenance + crowding };
}
