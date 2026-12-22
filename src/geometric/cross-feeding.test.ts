import { describe, expect, it } from "vitest";
import { create, DIRS, cellKey, emptyGraph, setEdge, type Circle } from "./model";
import { createChemicalField, type ChemicalField } from "./chemical-field";
import { bestOpening, crossFeedAdjacentCircles, dominantSpecies, CROSS_FEED_AMOUNT } from "./cross-feeding";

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
  // Hand-verified scenario: circle A has one chord (0,6) -> its best
  // opening is site 0, degree 1, "narrow". Circle B has three chords
  // all touching site 0 -> its best opening is site 0, degree 3,
  // "complex".
  //
  // A's field cell is [5, 3, 1]: carbon (index 0) is dominant.
  // reactiveShift(openingA) = (0+1)%3 = 1, so particleA's species
  // index advances from 0 to 1 -> nitrogen, shape "narrow".
  // fitsOpening(narrow, complex) = true (rank 0 <= rank 2) -> A->B
  // succeeds, drawing from A's OWN cell at index 1 (nitrogen, value 3,
  // enough for an uncapped CROSS_FEED_AMOUNT=2 draw) and crediting B.
  //
  // B's field cell is [1, 1, 5]: sulfur (index 2) is dominant.
  // reactiveShift(openingB) = (0+3)%3 = 0, so particleB's species
  // stays sulfur, shape "complex". fitsOpening(complex, narrow) =
  // false (rank 2 <= rank 0 is false) -> B->A never fires, so B's own
  // cell and A's energy are untouched by this direction.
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

  it("credits only the receiver in the direction that fits, drawing from the donor's own field cell -- never the donor's energy", () => {
    const { state, field, a, b } = buildScenario();
    crossFeedAdjacentCircles(state, field);
    expect(a.energy).toBe(5); // donor's own energy is never touched
    expect(b.energy).toBe(5 + CROSS_FEED_AMOUNT);
    expect(field.cells.get(cellKey(a.q, a.r))).toEqual([5, 3 - CROSS_FEED_AMOUNT, 1]); // nitrogen (index 1) drawn down
    expect(field.cells.get(cellKey(b.q, b.r))).toEqual([1, 1, 5]); // B->A never fit, B's cell untouched
    expect(field.crossFed).toBe(1);
    expect(state.counts.transfer).toBe(1);
    expect(state.events.at(-1)!.rule).toBe("transfer");
    expect(state.events.at(-1)!.circle).toBe(a.id);
  });

  it("never draws more from a field cell than it actually holds (capped, same discipline as exploitField)", () => {
    const { state, field, a, b } = buildScenario();
    field.cells.set(cellKey(a.q, a.r), [5, 1, 1]); // only 1 of nitrogen, below CROSS_FEED_AMOUNT=2
    crossFeedAdjacentCircles(state, field);
    expect(b.energy).toBe(5 + 1); // capped at what the cell held, not the full CROSS_FEED_AMOUNT
    expect(field.cells.get(cellKey(a.q, a.r))).toEqual([5, 0, 1]);
  });

  it("never attempts a transfer when either circle has no opening at all", () => {
    const { state, field, a, b } = buildScenario();
    a.graph = emptyGraph(); // no chords -> no openings
    crossFeedAdjacentCircles(state, field);
    expect(a.energy).toBe(5);
    expect(b.energy).toBe(5);
    expect(field.crossFed).toBe(0);
  });

  it("conserves the extended ledger exactly: what leaves the donor's field cell is exactly what the receiver's energy gains, and matches totalAbsorbed/injected", () => {
    const { state, field, b } = buildScenario();
    const fieldTotalBefore = [...field.cells.values()].reduce((sum, c) => sum + c.reduce((x, y) => x + y, 0), 0);
    const injectedBefore = state.injected;
    crossFeedAdjacentCircles(state, field);
    const fieldTotalAfter = [...field.cells.values()].reduce((sum, c) => sum + c.reduce((x, y) => x + y, 0), 0);
    expect(fieldTotalBefore - fieldTotalAfter).toBe(CROSS_FEED_AMOUNT); // exactly what left the field
    expect(b.energy - 5).toBe(CROSS_FEED_AMOUNT); // exactly what the receiver gained
    expect(state.injected - injectedBefore).toBe(CROSS_FEED_AMOUNT);
    expect(field.totalAbsorbed[1]).toBe(CROSS_FEED_AMOUNT); // nitrogen, the reacted species
  });

  it("does nothing for circles that are not lattice-adjacent", () => {
    const { state, field, a, b } = buildScenario();
    b.q = 50; b.r = 50; // far away, not a neighbor of a
    crossFeedAdjacentCircles(state, field);
    expect(a.energy).toBe(5);
    expect(b.energy).toBe(5);
    expect(field.crossFed).toBe(0);
  });
});
