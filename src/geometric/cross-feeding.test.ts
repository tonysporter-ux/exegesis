import { describe, expect, it } from "vitest";
import { create, DIRS, cellKey, emptyGraph, facingSite, setEdge, type Circle } from "./model";
import { createChemicalField, type ChemicalField } from "./chemical-field";
import { chamberTopology, openingPath } from "./chamber-topology";
import { bestOpening, crossFeedAdjacentCircles, dominantSpecies, facingOpening, CROSS_FEED_AMOUNT } from "./cross-feeding";
import { makeParticle, fitsOpening } from "./particles";
import { reactAtOpening, reactThroughPath } from "./metabolism";

describe("bestOpening", () => {
  it("returns undefined for an empty graph", () => {
    expect(bestOpening(emptyGraph())).toBeUndefined();
  });

  it("returns the single opening a lone chord makes", () => {
    const g = emptyGraph();
    setEdge(g, 0, 6, true);
    expect(bestOpening(g)).toEqual({ site: 0, degree: 1, kind: "narrow" });
  });

  it("picks the highest-degree opening when several exist", () => {
    const g = emptyGraph();
    setEdge(g, 0, 2, true);
    setEdge(g, 0, 4, true);
    setEdge(g, 0, 8, true); // site 0: degree 3 (complex)
    setEdge(g, 6, 9, true); // sites 6, 9: degree 1 each (narrow)
    expect(bestOpening(g)).toEqual({ site: 0, degree: 3, kind: "complex" });
  });

  it("breaks a degree tie by the lower site index", () => {
    const g = emptyGraph();
    setEdge(g, 1, 7, true); // sites 1, 7: both degree 1
    // site 1 comes first in ascending site order, so it wins the tie.
    expect(bestOpening(g)).toEqual({ site: 1, degree: 1, kind: "narrow" });
  });
});

describe("facingOpening", () => {
  it("returns the circle's only opening when it is also the one closest to the facing side", () => {
    const g = emptyGraph();
    setEdge(g, 0, 6, true);
    const topo = chamberTopology(g);
    expect(facingOpening(topo, g, 0)).toEqual({ site: 0, degree: 1, kind: "narrow" });
  });

  it("prefers a CLOSER lower-degree opening over the circle's single highest-degree one, when the high-degree one is several chord walls away", () => {
    // Three chords all touching site 0 make it the highest-degree
    // opening (degree 3, complex) -- but also split the disk into 4
    // chambers in a chain (chamberAdjacency: 0-1-2-3, see
    // chamber-topology.test.ts), with site 0 sitting between the two
    // END chambers (0 and 3) and sites 2/4/8 each bordering one of the
    // chambers in between. Facing direction 3 (site 7) sits deep in
    // chamber 2 -- two chord walls from site 0's own chambers, but
    // directly bordering site 4's chamber -- so the real closest
    // opening is site 4 (degree 1, narrow), not site 0.
    const g = emptyGraph();
    setEdge(g, 0, 2, true);
    setEdge(g, 0, 4, true);
    setEdge(g, 0, 8, true);
    const topo = chamberTopology(g);
    expect(facingSite(3)).toBe(7);
    expect(facingOpening(topo, g, 3)).toEqual({ site: 4, degree: 1, kind: "narrow" });
    // But facing the OTHER way (direction 0, site 1), site 0's own
    // opening directly borders that side (tied at distance 0 with
    // site 2's), and the degree tie-break correctly picks it.
    expect(facingSite(0)).toBe(1);
    expect(facingOpening(topo, g, 0)).toEqual({ site: 0, degree: 3, kind: "complex" });
  });

  it("returns undefined for a graph with no chords at all, regardless of direction", () => {
    const topo = chamberTopology(emptyGraph());
    for (let dir = 0; dir < 6; dir++) expect(facingOpening(topo, emptyGraph(), dir)).toBeUndefined();
  });

  it("agrees with bestOpening whenever a circle has only one opening total (nothing to discriminate between)", () => {
    const g = emptyGraph();
    setEdge(g, 3, 9, true);
    const topo = chamberTopology(g);
    for (let dir = 0; dir < 6; dir++) expect(facingOpening(topo, g, dir)).toEqual(bestOpening(g));
  });
});

describe("dominantSpecies", () => {
  it("returns the species with the highest concentration at a real cell", () => {
    const field = createChemicalField(1);
    field.cells.set(cellKey(0, 0), [5, 1, 1]);
    expect(dominantSpecies(field, 0, 0)).toBe("carbon");
    field.cells.set(cellKey(0, 0), [1, 1, 5]);
    expect(dominantSpecies(field, 0, 0)).toBe("sulfur");
  });

  it("falls back to the first species for a cell outside the field's area, without crashing", () => {
    const field = createChemicalField(1);
    expect(dominantSpecies(field, 9999, 9999)).toBe("carbon");
  });
});

describe("crossFeedAdjacentCircles", () => {
  // Hand-verified scenario, using facingOpening's own real
  // direction-aware pick for each side (see the "facingOpening" suite
  // above for why each side picks the opening it does -- this is NOT
  // simply each circle's single bestOpening): circle A has one chord
  // (0,6) -> facing B (direction 0), its only opening is site 0,
  // degree 1, "narrow". Circle B has three chords all touching site 0
  // (0,2),(0,4),(0,8) -> facing A (direction 3, the opposite), the
  // REAL closest opening is site 4, degree 1, "narrow" -- NOT site 0's
  // higher-degree "complex" opening, which sits 2 chord walls away
  // from the side actually facing A.
  //
  // A's field cell is [5, 3, 1]: carbon (index 0) is dominant.
  // reactiveShift(site 0, degree 1) = (0+1)%3 = 1, so particleA's
  // species index advances from 0 to 1 -> nitrogen, shape "narrow"
  // (A's own opening kind). fitsOpening(narrow, narrow) = true -> A->B
  // succeeds, drawing from A's OWN cell at index 1 (nitrogen, value 3,
  // enough for an uncapped CROSS_FEED_AMOUNT=2 draw) and crediting B.
  //
  // B's field cell is [1, 1, 5]: sulfur (index 2) is dominant.
  // B's particle now travels the REAL multi-step route (see
  // MULTI-STEP ROUTING in cross-feeding.ts's own header comment):
  // entry = bestOpening = site 0 (degree 3, complex); exit =
  // facingOpening = site 4 (degree 1, narrow); openingPath(B.graph, 0,
  // 4) = [site0, site8, site4] (site 8 is the real intermediate stop
  // -- see chamber-topology.test.ts's own chain-of-4-chambers case).
  // reactiveShift(0,3)=(0+3)%3=0 (species unchanged, shape->complex);
  // reactiveShift(8,1)=(8+1)%3=0 (species STILL unchanged, shape
  // ->narrow); reactiveShift(4,1)=(4+1)%3=2 (species (2+2)%3=1 ->
  // nitrogen, shape stays narrow). Both intermediate shifts happen to
  // be exactly 0 mod 3 for THIS graph, so the final result (nitrogen,
  // narrow) is IDENTICAL to what reacting once at site 4 alone would
  // give -- a genuine coincidence of this particular graph's
  // arithmetic, not evidence the multi-step path is a no-op in
  // general (see the "multi-step routing produces a real difference"
  // test below for a graph where it isn't). fitsOpening(narrow,
  // narrow) = true -> B->A ALSO succeeds now (it did not with the
  // old, direction-blind bestOpening, which always picked B's site-0
  // "complex" opening regardless of which neighbor B was facing),
  // drawing from B's OWN cell at index 1 (nitrogen, value 1, capped
  // below the full CROSS_FEED_AMOUNT=2) and crediting A.
  function buildScenario(): { state: ReturnType<typeof create>; field: ChemicalField; a: Circle; b: Circle } {
    const state = create(1, "cluster");
    const a = state.circles[0]!;
    const b = state.circles[1]!;
    a.q = 0; a.r = 0;
    b.q = DIRS[0]![0]; b.r = DIRS[0]![1];
    state.circles = [a, b];
    state.bonds = [];
    a.graph = emptyGraph();
    setEdge(a.graph, 0, 6, true);
    b.graph = emptyGraph();
    setEdge(b.graph, 0, 2, true);
    setEdge(b.graph, 0, 4, true);
    setEdge(b.graph, 0, 8, true);
    a.energy = 5;
    b.energy = 5;
    const field = createChemicalField(1);
    field.cells.set(cellKey(a.q, a.r), [5, 3, 1]);
    field.cells.set(cellKey(b.q, b.r), [1, 1, 5]);
    return { state, field, a, b };
  }

  it("credits each receiver via the direction-aware opening that actually fits, drawing from the donor's own field cell -- never the donor's energy", () => {
    const { state, field, a, b } = buildScenario();
    crossFeedAdjacentCircles(state, field);
    expect(a.energy).toBe(5 + 1); // B->A: capped at what B's cell held (see below)
    expect(b.energy).toBe(5 + CROSS_FEED_AMOUNT); // A->B: uncapped, full CROSS_FEED_AMOUNT
    expect(field.cells.get(cellKey(a.q, a.r))).toEqual([5, 3 - CROSS_FEED_AMOUNT, 1]); // nitrogen (index 1) drawn down by A->B
    expect(field.cells.get(cellKey(b.q, b.r))).toEqual([1, 0, 5]); // nitrogen (index 1) drawn down by B->A
    expect(field.crossFed).toBe(2);
    expect(state.counts.transfer).toBe(2);
    expect(state.events.at(-2)!.rule).toBe("transfer");
    expect(state.events.at(-2)!.circle).toBe(a.id);
    expect(state.events.at(-1)!.circle).toBe(b.id);
  });

  it("never draws more from a field cell than it actually holds (capped, same discipline as exploitField)", () => {
    const { state, field, b } = buildScenario();
    field.cells.set(cellKey(b.q, b.r), [1, 0, 5]); // no nitrogen at all for B to donate
    crossFeedAdjacentCircles(state, field);
    expect(b.energy).toBe(5 + CROSS_FEED_AMOUNT); // A->B still delivers the full amount
    expect(field.cells.get(cellKey(b.q, b.r))).toEqual([1, 0, 5]); // B had none to give, so none left
  });

  it("never attempts a transfer when either circle has no opening at all", () => {
    const { state, field, a, b } = buildScenario();
    a.graph = emptyGraph(); // no chords -> no openings
    crossFeedAdjacentCircles(state, field);
    expect(a.energy).toBe(5);
    expect(b.energy).toBe(5);
    expect(field.crossFed).toBe(0);
  });

  it("conserves the extended ledger exactly: what leaves the field in total is exactly what both receivers' energy gains sum to, and matches totalAbsorbed/injected", () => {
    const { state, field, a, b } = buildScenario();
    const fieldTotalBefore = [...field.cells.values()].reduce((sum, c) => sum + c.reduce((x, y) => x + y, 0), 0);
    const injectedBefore = state.injected;
    crossFeedAdjacentCircles(state, field);
    const fieldTotalAfter = [...field.cells.values()].reduce((sum, c) => sum + c.reduce((x, y) => x + y, 0), 0);
    const totalCredited = (a.energy - 5) + (b.energy - 5);
    expect(fieldTotalBefore - fieldTotalAfter).toBe(totalCredited); // exactly what left the field
    expect(state.injected - injectedBefore).toBe(totalCredited);
    expect(field.totalAbsorbed[1]).toBe(totalCredited); // nitrogen, the only reacted species here
  });

  it("does nothing for circles that are not lattice-adjacent", () => {
    const { state, field, a, b } = buildScenario();
    b.q = 50; b.r = 50; // far away, not a neighbor of a
    crossFeedAdjacentCircles(state, field);
    expect(a.energy).toBe(5);
    expect(b.energy).toBe(5);
    expect(field.crossFed).toBe(0);
  });

  // The scenario above happens to land on the same final species a
  // single reaction at the exit opening alone would give (see its own
  // comment for why -- both intermediate shifts are 0 mod 3 for that
  // particular graph). This is a SEPARATE, independently hand-checked
  // graph where that is not true, to confirm the multi-step route is
  // doing real work, not a no-op dressed up in new code. Chords
  // (0,10),(1,4),(1,9),(3,5),(4,5),(4,9): bestOpening (entry) is site
  // 4 (degree 3, complex); facing direction 0, the real closest
  // opening (exit) is site 1 (degree 2, wide); openingPath(topo, graph, 4,
  // 1) = [site4, site3, site1] -- site 3 (degree 1, narrow) is the
  // real intermediate stop, confirmed directly (not assumed) via
  // `/tmp/find_divergent.ts`-style search before writing this test.
  // reactiveShift(4,3)=(4+3)%3=1, reactiveShift(3,1)=(3+1)%3=1,
  // reactiveShift(1,2)=(1+2)%3=0: starting from carbon (index 0), the
  // multi-step route gives (0+1)%3=1 -> nitrogen -> (1+1)%3=2 ->
  // sulfur -> (2+0)%3=2 -> sulfur, while a single reaction at site 1
  // alone would give (0+0)%3=0 -> carbon, unchanged. Different final
  // species -- a real, checkable divergence.
  it("multi-step routing produces a genuinely different result than a single reaction at the exit opening alone", () => {
    const g = emptyGraph();
    for (const [a, b] of [[0, 10], [1, 4], [1, 9], [3, 5], [4, 5], [4, 9]] as const) setEdge(g, a, b, true);
    const entry = bestOpening(g)!;
    expect(entry).toEqual({ site: 4, degree: 3, kind: "complex" });
    const topo = chamberTopology(g);
    const exit = facingOpening(topo, g, 0)!;
    expect(exit).toEqual({ site: 1, degree: 2, kind: "wide" });
    const path = openingPath(topo, g, entry.site, exit.site);
    expect(path.map((o) => o.site)).toEqual([4, 3, 1]);

    const singleStep = reactAtOpening(makeParticle("carbon", exit.kind), exit);
    const multiStep = reactThroughPath(makeParticle("carbon", entry.kind), path);
    expect(singleStep).toEqual({ species: "carbon", shape: "wide" });
    expect(multiStep).toEqual({ species: "sulfur", shape: "wide" });
    expect(singleStep.species).not.toBe(multiStep.species);
    // both still fit this exit opening (same final shape either way),
    // so this divergence would actually change which species a real
    // cross-feed credits, not just an internal detail with no
    // observable effect.
    expect(fitsOpening(singleStep, exit)).toBe(true);
    expect(fitsOpening(multiStep, exit)).toBe(true);
  });
});
