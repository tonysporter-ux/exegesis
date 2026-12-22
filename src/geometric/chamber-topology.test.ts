import { describe, expect, it } from "vitest";
import { emptyGraph, setEdge, SITES, EDGES, edgeSites, type Graph } from "./model";
import { chamberCount } from "./chambers";
import { chamberTopology, openingChambers } from "./chamber-topology";

function xorshift(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
}

describe("chamberTopology -- hand-verified small cases", () => {
  it("no chords: one chamber, every arc borders it, no adjacency", () => {
    const topo = chamberTopology(emptyGraph());
    expect(topo.chamberCount).toBe(1);
    expect(topo.arcChamber).toEqual(new Array(SITES).fill(0));
    expect(topo.chamberAdjacency).toEqual([]);
  });

  it("one diametric chord (0,6): two chambers split along the diameter, adjacent via that chord", () => {
    const g = emptyGraph();
    setEdge(g, 0, 6, true);
    const topo = chamberTopology(g);
    expect(topo.chamberCount).toBe(2);
    // sites 0..5 (the arcs 0,1,2,3,4,5 running up to the chord) are one
    // side, sites 6..11 the other -- some single consistent labeling.
    const sideOf = (arc: number) => topo.arcChamber[arc];
    expect(new Set([0, 1, 2, 3, 4, 5].map(sideOf)).size).toBe(1);
    expect(new Set([6, 7, 8, 9, 10, 11].map(sideOf)).size).toBe(1);
    expect(sideOf(0)).not.toBe(sideOf(6));
    expect(topo.chamberAdjacency).toEqual([{ a: Math.min(sideOf(0)!, sideOf(6)!), b: Math.max(sideOf(0)!, sideOf(6)!), chordIndex: 0 }]);
  });

  it("two ordinary crossing chords (0,5)+(2,9): four pie-wedge chambers in a 4-cycle, never opposite-wedge adjacency", () => {
    const g = emptyGraph();
    setEdge(g, 0, 5, true);
    setEdge(g, 2, 9, true);
    const topo = chamberTopology(g);
    expect(topo.chamberCount).toBe(4);
    // Exactly 4 adjacency edges (a 4-cycle: each wedge touches its two
    // neighbors, never the opposite one across the single crossing
    // point alone).
    expect(topo.chamberAdjacency).toHaveLength(4);
    const pairs = new Set(topo.chamberAdjacency.map((e) => `${e.a}-${e.b}`));
    expect(pairs.size).toBe(4); // no duplicate pair
    // Every chamber touches exactly 2 others (a simple 4-cycle).
    const touchCount = new Map<number, number>();
    for (const e of topo.chamberAdjacency) {
      touchCount.set(e.a, (touchCount.get(e.a) ?? 0) + 1);
      touchCount.set(e.b, (touchCount.get(e.b) ?? 0) + 1);
    }
    for (let c = 0; c < 4; c++) expect(touchCount.get(c)).toBe(2);
  });

  it("three concurrent diameters: six pie slices in a 6-cycle, never meeting only at the shared center counted as adjacency", () => {
    const g = emptyGraph();
    setEdge(g, 0, 6, true);
    setEdge(g, 2, 8, true);
    setEdge(g, 4, 10, true);
    const topo = chamberTopology(g);
    expect(topo.chamberCount).toBe(6);
    expect(topo.chamberAdjacency).toHaveLength(6); // a 6-cycle, not a denser graph
    const touchCount = new Map<number, number>();
    for (const e of topo.chamberAdjacency) {
      touchCount.set(e.a, (touchCount.get(e.a) ?? 0) + 1);
      touchCount.set(e.b, (touchCount.get(e.b) ?? 0) + 1);
    }
    for (let c = 0; c < 6; c++) expect(touchCount.get(c)).toBe(2); // each slice touches only its two angular neighbors
  });

  it("a chord between two ADJACENT sites creates a real sliver chamber (the degenerate case the fuzz test caught)", () => {
    // (4,11): an ordinary, non-adjacent chord dividing the disk in two.
    // (6,7) and (7,8): chords between immediately adjacent sites --
    // each makes a thin sliver chamber between the chord and the
    // boundary arc running right beside it.
    const g = emptyGraph();
    setEdge(g, 4, 11, true);
    setEdge(g, 6, 7, true);
    setEdge(g, 7, 8, true);
    const topo = chamberTopology(g);
    expect(topo.chamberCount).toBe(chamberCount(g));
    expect(topo.chamberCount).toBe(4);
    // Every arc still borders exactly one real chamber -- the slivers
    // included -- and the chord-between-adjacent-sites chambers are
    // reachable only via arcs 6 and 7 respectively (one arc each,
    // consistent with a thin two-edge sliver).
    const arcsOf = (chamberIndex: number) => topo.arcChamber.map((c, arc) => (c === chamberIndex ? arc : -1)).filter((a) => a >= 0);
    const sliverChambers = [...new Set(topo.arcChamber)].filter((c) => arcsOf(c).length === 1);
    expect(sliverChambers.length).toBe(2);
    expect(new Set(sliverChambers.flatMap(arcsOf))).toEqual(new Set([6, 7]));
  });
});

describe("chamberTopology -- cross-checked against chambers.ts's own trusted chamberCount", () => {
  it("agrees on chamber count across thousands of random graphs (0..9 chords), never throwing", () => {
    const rng = xorshift(42);
    let checked = 0;
    for (let trial = 0; trial < 5000; trial++) {
      const g: Graph = emptyGraph();
      const numChords = rng() % 10;
      for (let k = 0; k < numChords; k++) {
        const idx = rng() % EDGES;
        const [a, b] = edgeSites(idx);
        setEdge(g, a, b, true);
      }
      const topo = chamberTopology(g);
      expect(topo.chamberCount).toBe(chamberCount(g));
      checked++;
    }
    expect(checked).toBe(5000);
  });

  it("agrees on chamber count across thousands of random DENSE graphs (0..14 chords, up to MAX_CHORDS), never throwing", () => {
    const rng = xorshift(777);
    let checked = 0;
    for (let trial = 0; trial < 5000; trial++) {
      const g: Graph = emptyGraph();
      const numChords = rng() % 15;
      for (let k = 0; k < numChords; k++) {
        const idx = rng() % EDGES;
        const [a, b] = edgeSites(idx);
        setEdge(g, a, b, true);
      }
      const topo = chamberTopology(g);
      expect(topo.chamberCount).toBe(chamberCount(g));
      checked++;
    }
    expect(checked).toBe(5000);
  });

  it("every chamber index referenced by arcChamber/chamberAdjacency is in range, and no chamber is adjacent to itself", () => {
    const rng = xorshift(314159);
    for (let trial = 0; trial < 5000; trial++) {
      const g: Graph = emptyGraph();
      const numChords = rng() % 15;
      for (let k = 0; k < numChords; k++) {
        const idx = rng() % EDGES;
        const [a, b] = edgeSites(idx);
        setEdge(g, a, b, true);
      }
      const topo = chamberTopology(g);
      for (const c of topo.arcChamber) expect(c).toBeGreaterThanOrEqual(0), expect(c).toBeLessThan(topo.chamberCount);
      for (const e of topo.chamberAdjacency) {
        expect(e.a).not.toBe(e.b);
        expect(e.a).toBeGreaterThanOrEqual(0);
        expect(e.b).toBeLessThan(topo.chamberCount);
      }
    }
  });
});

describe("openingChambers", () => {
  it("returns before/after chambers for every site, equal to each other away from any chord", () => {
    const result = openingChambers(emptyGraph());
    expect(result).toHaveLength(SITES);
    for (const r of result) expect(r.before).toBe(r.after);
  });

  it("gives DIFFERENT before/after chambers exactly at a chord's own two endpoint sites, same as the diameter case", () => {
    const g = emptyGraph();
    setEdge(g, 0, 6, true);
    const result = openingChambers(g);
    const at = (site: number) => result.find((r) => r.site === site)!;
    expect(at(0).before).not.toBe(at(0).after); // site 0: arc from 11 and arc to 1 are on opposite sides of the chord
    expect(at(6).before).not.toBe(at(6).after);
    // every other site, untouched by the chord, has equal before/after
    for (const site of [1, 2, 3, 4, 5, 7, 8, 9, 10, 11]) expect(at(site).before).toBe(at(site).after);
  });
});
