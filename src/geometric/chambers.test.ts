import { describe, expect, it } from "vitest";
import { emptyGraph, setEdge } from "./model";
import { chamberCount } from "./chambers";

function graph(pairs: [number, number][]): ReturnType<typeof emptyGraph> {
  const g = emptyGraph();
  for (const [a, b] of pairs) setEdge(g, a, b, true);
  return g;
}

// Every expected count below was cross-checked against an independent
// Python re-implementation of the same Euler's-formula approach before
// being hardcoded here -- catching a TS-specific bug (off-by-one,
// wrong filter, etc.) that an error shared between both would not.
describe("chamberCount", () => {
  it("an empty graph (no chords) is a single undivided chamber", () => {
    expect(chamberCount(emptyGraph())).toBe(1);
  });

  it("a single chord splits the disk into exactly 2 chambers", () => {
    expect(chamberCount(graph([[0, 6]]))).toBe(2);
  });

  it("two non-crossing chords make 3 chambers", () => {
    expect(chamberCount(graph([[0, 3], [6, 9]]))).toBe(3);
  });

  it("two ordinary crossing chords make 4 chambers", () => {
    expect(chamberCount(graph([[0, 5], [2, 9]]))).toBe(4);
  });

  it("THE CENTRAL CASE: all three RECEPTOR_PAIRS-shaped diameters held at once are concurrent at the exact center, making 6 chambers -- not 7, which a naive 1+chords+crossingPairs formula would wrongly give by assuming no three chords ever meet at one point", () => {
    expect(chamberCount(graph([[0, 6], [4, 10], [8, 2]]))).toBe(6);
  });

  it("three chords that genuinely cross at three distinct, well-separated points (confirmed numerically, not assumed) make 7 chambers -- the contrasting case that proves chamberCount tells concurrent from merely-nearby crossings correctly, rather than always collapsing to the lower count", () => {
    expect(chamberCount(graph([[0, 3], [1, 4], [2, 5]]))).toBe(7);
  });

  it("a 4-way accidental concurrency (not involving any diameter) found by scanning this circle's own diagonals makes 8 chambers, not the 11 four pairwise-crossing-but-not-concurrent lines would make -- regular-polygon diagonals have more of these than just the obvious center case, so this is checked by example, not assumed away", () => {
    expect(chamberCount(graph([[0, 4], [1, 5], [2, 7], [3, 10]]))).toBe(8);
  });

  it("two chords sharing an endpoint meet exactly at that site, not at a new interior point -- same chamber count as any other 2-chord fan, no phantom crossing counted", () => {
    expect(chamberCount(graph([[0, 4], [0, 8]]))).toBe(3);
  });

  it("all 6 possible diameters together are all concurrent at the exact center simultaneously (15 = C(6,2) pairwise crossings collapsing to one vertex) -- 12 chambers, a clean 12-slice pie, not the 22 = 1+6+15 a naive formula would give", () => {
    expect(chamberCount(graph([[0, 6], [1, 7], [2, 8], [3, 9], [4, 10], [5, 11]]))).toBe(12);
  });
});
