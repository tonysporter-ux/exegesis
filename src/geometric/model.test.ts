import { describe, expect, it } from "vitest";
import {
  DIRS, EDGES, MAX_INTEGRITY, SITES, create, degree, diagnostics, directionTo, edgeIndex, edgeSites, emptyGraph, facingSite, hasEdge,
  importSnapshot, mutate, opposite, reservoirLeft, rotateGraph, sameGraph, setEdge, step, type State,
} from "./model";

function graph(pairs: [number, number][]): ReturnType<typeof emptyGraph> {
  const g = emptyGraph();
  for (const [a, b] of pairs) setEdge(g, a, b, true);
  return g;
}
function pair(ga: [number, number][], gb: [number, number][]): State {
  const s = create(1, "cluster");
  s.circles = [
    { id: 0, q: 0, r: 0, rot: 0, graph: graph(ga), energy: 10, integrity: MAX_INTEGRITY, reserve: 2 },
    { id: 1, q: 1, r: 0, rot: 0, graph: graph(gb), energy: 10, integrity: MAX_INTEGRITY, reserve: 2 },
  ];
  s.bonds = []; s.rate = 0; s.heat = 0;
  s.initialEnergy = 20; s.initialMaterial = 4 + ga.length + gb.length;
  return s;
}

describe("Geometric Circle Chemistry", () => {
  it("replays identically for the same seed, including snapshot continuation", () => {
    for (const mode of ["cluster", "scatter"] as const) {
      const a = create(12345, mode), b = create(12345, mode);
      for (let i = 0; i < 300; i++) { step(a); step(b); }
      expect(a).toEqual(b);
      const restored = importSnapshot(JSON.stringify(a));
      for (let i = 0; i < 100; i++) { step(a); step(restored); }
      expect(restored).toEqual(a);
    }
    expect(create(12346)).not.toEqual(create(12345));
  });

  it("indexes all 66 chords bijectively and rotates geometry in 30 degree steps", () => {
    const seen = new Set<number>();
    for (let a = 0; a < SITES; a++) for (let b = a + 1; b < SITES; b++) {
      const i = edgeIndex(a, b);
      expect(edgeIndex(b, a)).toBe(i);
      expect(edgeSites(i)).toEqual([a, b]);
      seen.add(i);
    }
    expect(seen.size).toBe(EDGES);
    const triangle = graph([[0, 4], [4, 8], [8, 0]]);
    expect(sameGraph(rotateGraph(triangle, 4), triangle)).toBe(true);
    expect(sameGraph(rotateGraph(triangle, 1), triangle)).toBe(false);
    expect(hasEdge(rotateGraph(triangle, 1), 1, 5)).toBe(true);
    expect(sameGraph(rotateGraph(triangle, 12), triangle)).toBe(true);
    const star = graph([[0, 4], [0, 6], [0, 8]]);
    expect(degree(rotateGraph(star, 3), 3)).toBe(3);
    expect(degree(rotateGraph(star, 3), 0)).toBe(0);
  });

  it("packs six around one with opposite contact-facing sites", () => {
    const s = create(7, "cluster");
    expect(s.circles).toHaveLength(7);
    const centre = s.circles[0]!;
    for (let d = 0; d < 6; d++) {
      const n = s.circles.find(c => c.q === centre.q + DIRS[d]![0] && c.r === centre.r + DIRS[d]![1])!;
      expect(directionTo(centre, n)).toBe(d);
      expect(directionTo(n, centre)).toBe(opposite(d));
      expect((facingSite(d) + 6) % SITES).toBe(facingSite(opposite(d)));
    }
    expect(directionTo(centre, { q: 2, r: 0 })).toBe(-1);
  });

  it("adheres only when both facing sites carry chords, otherwise records a null contact", () => {
    const incompatible = pair([[0, 6]], [[0, 6]]);
    for (let i = 0; i < 20; i++) step(incompatible);
    expect(incompatible.bonds).toHaveLength(0);
    expect(incompatible.nullContacts).toBeGreaterThan(0);
    expect(incompatible.counts.adhere).toBe(0);
    let bondedAtSomePoint = false;
    for (let seed = 1; seed <= 6 && !bondedAtSomePoint; seed++) {
      const compatible = pair([[1, 5], [1, 9], [1, 3]], [[7, 11], [7, 3], [7, 5]]);
      compatible.rng = seed;
      for (let i = 0; i < 5 && !bondedAtSomePoint; i++) { step(compatible); bondedAtSomePoint = compatible.bonds.length === 1; }
    }
    expect(bondedAtSomePoint).toBe(true);
  });

  it("breaks bonds under stress when supporting chords disappear", () => {
    const s = pair([[1, 7]], [[7, 1]]);
    s.bonds = [{ a: 0, b: 1 }];
    s.circles[0]!.graph = graph([[2, 8]]);
    s.circles[0]!.integrity = 1;
    s.circles[0]!.energy = 0; s.circles[1]!.energy = 0;
    s.initialEnergy = 0;
    step(s);
    expect(s.bonds).toHaveLength(0);
    expect(s.counts.stressBreak + s.counts.fragment).toBeGreaterThan(0);
    expect(diagnostics(s).materialError).toBe(0);
  });

  it("conserves energy and material through long runs and operator mutation", () => {
    const s = create(99, "scatter");
    for (let i = 0; i < 1500; i++) {
      step(s);
      const d = diagnostics(s);
      expect(d.energyError).toBe(0);
      expect(d.materialError).toBe(0);
      for (const c of s.circles) { expect(c.energy).toBeGreaterThanOrEqual(0); expect(c.reserve).toBeGreaterThanOrEqual(0); }
    }
    const target = s.circles.find(c => c.energy >= 2 && c.reserve >= 1)!;
    const chords = hasEdge(target.graph, 0, 6);
    expect(mutate(s, target.id, 0, 6)).toBe(true);
    expect(hasEdge(target.graph, 0, 6)).toBe(!chords);
    expect(diagnostics(s).energyError).toBe(0);
    expect(diagnostics(s).materialError).toBe(0);
    expect(mutate(s, target.id, 3, 3)).toBe(false);
    expect(s.events.length).toBeLessThanOrEqual(200);
  });

  it("keeps advancing past 20,000 ticks with bounded memory and no slow-down after energy runs out", () => {
    for (const mode of ["cluster", "scatter"] as const) {
      const s = create(4475, mode);
      let worst = 0;
      for (let i = 0; i < 20000; i++) {
        const t0 = performance.now();
        step(s);
        worst = Math.max(worst, performance.now() - t0);
        if (i % 1000 === 999) {
          expect(s.events.length).toBeLessThanOrEqual(200);
          expect(diagnostics(s).energyError).toBe(0);
          expect(diagnostics(s).materialError).toBe(0);
        }
      }
      expect(s.tick).toBe(20000);
      expect(reservoirLeft(s)).toBe(0);
      expect(worst).toBeLessThan(50);
      const snapshot = JSON.stringify(s);
      expect(snapshot.length).toBeLessThan(100_000);
      expect(importSnapshot(snapshot)).toEqual(s);
    }
  });

  it("keeps driving the system with an unlimited reservoir and still balances the ledger", () => {
    const open = create(2024, "cluster", { capacity: 0, rate: 2 });
    const closed = create(2024, "cluster");
    for (let i = 0; i < 6000; i++) { step(open); step(closed); }
    expect(reservoirLeft(closed)).toBe(0);
    expect(closed.injected).toBe(3000);
    expect(reservoirLeft(open)).toBe(Infinity);
    expect(open.injected).toBe(12000);
    expect(diagnostics(open).energyError).toBe(0);
    expect(diagnostics(open).materialError).toBe(0);
    const late = Object.values(open.counts).reduce((a, b) => a + b, 0);
    for (let i = 0; i < 500; i++) step(open);
    expect(Object.values(open.counts).reduce((a, b) => a + b, 0)).toBeGreaterThan(late);
    expect(importSnapshot(JSON.stringify(open))).toEqual(open);
    expect(() => create(1, "cluster", { rate: -1 })).toThrow();
    expect(() => create(1, "cluster", { capacity: 1.5 })).toThrow();
  });

  it("rejects malformed snapshots", () => {
    const s = create(5);
    expect(() => importSnapshot(JSON.stringify({ ...s, version: 2 }))).toThrow();
    expect(() => importSnapshot(JSON.stringify({ ...s, bonds: [{ a: 0, b: 99 }] }))).toThrow();
    expect(() => importSnapshot(JSON.stringify({ ...s, circles: [{ ...s.circles[0], q: 50 }] }))).toThrow();
  });
});
