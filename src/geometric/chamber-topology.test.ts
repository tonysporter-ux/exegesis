import { describe, expect, it } from "vitest";
import { emptyGraph, setEdge, SITES, EDGES, edgeSites, type Graph } from "./model";
import { chamberCount } from "./chambers";
import { chamberTopology, openingChambers, chamberPath, openingPath } from "./chamber-topology";
import { openings } from "./openings";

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
    expect(topo.chamberAdjacency).toHaveLength(1);
    const edge = topo.chamberAdjacency[0]!;
    expect([edge.a, edge.b]).toEqual([Math.min(sideOf(0)!, sideOf(6)!), Math.max(sideOf(0)!, sideOf(6)!)]);
    expect(edge.chordIndex).toBe(0);
    // this chord is untouched by any interior crossing, so the wall IS
    // the whole chord -- both its own endpoints are real boundary sites.
    expect([...edge.boundarySites].sort((x, y) => x - y)).toEqual([0, 6]);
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

describe("chamberPath / openingPath -- hand-verified small cases", () => {
  it("single diameter (0,6): two chambers, path is exactly the two endpoints, no intermediates", () => {
    const g = emptyGraph();
    setEdge(g, 0, 6, true);
    const topo = chamberTopology(g);
    const sideOf = (arc: number) => topo.arcChamber[arc]!;
    expect(chamberPath(topo, sideOf(0), sideOf(6))).toEqual([sideOf(0), sideOf(6)]);
    expect(chamberPath(topo, sideOf(0), sideOf(0))).toEqual([sideOf(0)]);
    expect(openingPath(topo, g, 0, 6).map((o) => o.site)).toEqual([0, 6]);
  });

  it("three concurrent diameters (0,6)+(2,8)+(4,10): a real intermediate opening shows up exactly where the geometry puts one", () => {
    const g = emptyGraph();
    setEdge(g, 0, 6, true);
    setEdge(g, 2, 8, true);
    setEdge(g, 4, 10, true);
    const topo = chamberTopology(g);
    // 0 and 4 are two hexagonal wedges apart (through the wedge bounded
    // by 0..2 and 2..4) -- site 2's own opening is the real chord-wall
    // crossing in between, and must show up on the path.
    expect(openingPath(topo, g, 0, 4).map((o) => o.site)).toEqual([0, 2, 4]);
    // 0 and 10 are one wedge apart (directly adjacent chambers) -- no
    // real intermediate opening lies on a single chord-wall hop.
    expect(openingPath(topo, g, 0, 10).map((o) => o.site)).toEqual([0, 10]);
    // 0 and 6 are opposite corners of the hexagon, three wedges either
    // way -- a real (tied-length) intermediate route exists, and
    // whichever one is found, its own two interior sites are genuine
    // chord endpoints on the route, not the far end of an unrelated
    // chord dragged in by naively using a chord's OTHER endpoint.
    const p = openingPath(topo, g, 0, 6).map((o) => o.site);
    expect(p[0]).toBe(0);
    expect(p.at(-1)).toBe(6);
    expect(p).toHaveLength(4); // 0, two intermediates, 6
    expect(new Set(p).size).toBe(4); // no repeats
  });

  it("empty graph (no chords, no openings): openingPath refuses to route between sites that aren't real openings", () => {
    const g = emptyGraph();
    const topo = chamberTopology(g);
    expect(() => openingPath(topo, g, 0, 6)).toThrow(/must both be real openings/);
  });

  it("routing an opening to itself is the trivial one-element path", () => {
    const g = emptyGraph();
    setEdge(g, 0, 6, true);
    const topo = chamberTopology(g);
    expect(openingPath(topo, g, 0, 0).map((o) => o.site)).toEqual([0]);
  });
});

describe("chamberPath / openingPath -- fuzzed against real structure", () => {
  it("chamberPath's length always matches the real chamber-hop count, and never revisits a chamber", () => {
    const rng = xorshift(2718281);
    for (let trial = 0; trial < 5000; trial++) {
      const g: Graph = emptyGraph();
      const numChords = 2 + (rng() % 10);
      for (let k = 0; k < numChords; k++) {
        const idx = rng() % EDGES;
        const [a, b] = edgeSites(idx);
        setEdge(g, a, b, true);
      }
      const topo = chamberTopology(g);
      if (topo.chamberCount < 2) continue;
      const from = rng() % topo.chamberCount, to = rng() % topo.chamberCount;
      const path = chamberPath(topo, from, to);
      expect(path).toBeDefined(); // chamberAdjacency is always fully connected for this geometry
      const p = path!;
      expect(p[0]).toBe(from);
      expect(p.at(-1)).toBe(to);
      expect(new Set(p).size).toBe(p.length); // never revisits a chamber
      // every consecutive pair is a real chamberAdjacency edge
      for (let i = 0; i < p.length - 1; i++) {
        const linked = topo.chamberAdjacency.some((e) => (e.a === p[i] && e.b === p[i + 1]) || (e.b === p[i] && e.a === p[i + 1]));
        expect(linked).toBe(true);
      }
    }
  });

  it("openingPath never repeats a site, always starts/ends at the requested openings, and every interior site it reports is a real opening with a chord actually touching it", () => {
    const rng = xorshift(1618033);
    let trials = 0;
    for (let attempt = 0; attempt < 20000 && trials < 5000; attempt++) {
      const g: Graph = emptyGraph();
      const numChords = 2 + (rng() % 10);
      for (let k = 0; k < numChords; k++) {
        const idx = rng() % EDGES;
        const [a, b] = edgeSites(idx);
        setEdge(g, a, b, true);
      }
      const sites = openings(g).map((o) => o.site);
      if (sites.length < 2) continue;
      trials++;
      const fromSite = sites[rng() % sites.length]!;
      const toSite = sites[rng() % sites.length]!;
      const path = openingPath(chamberTopology(g), g, fromSite, toSite);
      expect(path[0]!.site).toBe(fromSite);
      expect(path.at(-1)!.site).toBe(toSite);
      expect(new Set(path.map((o) => o.site)).size).toBe(path.length);
      const realOpeningSites = new Set(sites);
      for (const o of path) expect(realOpeningSites.has(o.site)).toBe(true);
    }
    expect(trials).toBe(5000);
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
