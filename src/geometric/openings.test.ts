import { describe, expect, it } from "vitest";
import { emptyGraph, setEdge, SITES } from "./model";
import { openings, OPENING_KINDS } from "./openings";

function graph(pairs: [number, number][]): ReturnType<typeof emptyGraph> {
  const g = emptyGraph();
  for (const [a, b] of pairs) setEdge(g, a, b, true);
  return g;
}

describe("openings", () => {
  it("an empty graph has no openings at all", () => {
    expect(openings(emptyGraph())).toEqual([]);
  });

  it("a single chord creates exactly two narrow openings, one at each endpoint, and nothing elsewhere", () => {
    const result = openings(graph([[0, 6]]));
    expect(result).toHaveLength(2);
    const bySite = new Map(result.map((o) => [o.site, o]));
    expect(bySite.get(0)).toEqual({ site: 0, degree: 1, kind: "narrow" });
    expect(bySite.get(6)).toEqual({ site: 6, degree: 1, kind: "narrow" });
  });

  it("two chords sharing one endpoint make that site a wide opening, while the other two endpoints stay narrow", () => {
    const result = openings(graph([[0, 4], [0, 8]]));
    const bySite = new Map(result.map((o) => [o.site, o]));
    expect(bySite.get(0)).toEqual({ site: 0, degree: 2, kind: "wide" });
    expect(bySite.get(4)).toEqual({ site: 4, degree: 1, kind: "narrow" });
    expect(bySite.get(8)).toEqual({ site: 8, degree: 1, kind: "narrow" });
    expect(result).toHaveLength(3);
  });

  it("three or more chords sharing one endpoint make that site a complex opening", () => {
    const result = openings(graph([[0, 3], [0, 6], [0, 9]]));
    const bySite = new Map(result.map((o) => [o.site, o]));
    expect(bySite.get(0)).toEqual({ site: 0, degree: 3, kind: "complex" });
  });

  it("a site touched by many chords is still just 'complex', not a distinct tier per degree -- see this module's own header comment on why", () => {
    // Fan every other site into site 0 -- as many chords as fit without a duplicate edge.
    const pairs: [number, number][] = [];
    for (let s = 1; s < SITES; s++) pairs.push([0, s]);
    const result = openings(graph(pairs));
    const zero = result.find((o) => o.site === 0)!;
    expect(zero.degree).toBe(SITES - 1);
    expect(zero.kind).toBe("complex");
  });

  it("a site with no chord touching it is omitted entirely, not returned as a zero-size opening", () => {
    const result = openings(graph([[0, 6]]));
    const sites = result.map((o) => o.site);
    for (let s = 0; s < SITES; s++) if (s !== 0 && s !== 6) expect(sites).not.toContain(s);
  });

  it("OPENING_KINDS lists exactly the three kinds this module ever returns, in degree order", () => {
    expect(OPENING_KINDS).toEqual(["narrow", "wide", "complex"]);
  });
});
