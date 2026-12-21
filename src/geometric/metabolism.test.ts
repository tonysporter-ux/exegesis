import { describe, expect, it } from "vitest";
import { emptyGraph, setEdge } from "./model";
import type { Opening } from "./openings";
import { makeParticle } from "./particles";
import { attemptCrossFeed, enterableOpenings, reactAtOpening, reactiveShift, reactThroughPath } from "./metabolism";

// Three hand-picked openings, deliberately not sharing a site or
// degree, used across every test below so the expected values (hand
// -computed and shown in the comments) stay consistent and easy to
// re-derive.
const A: Opening = { site: 0, degree: 1, kind: "narrow" }; // shift = (0+1)%3 = 1
const B: Opening = { site: 2, degree: 2, kind: "wide" }; // shift = (2+2)%3 = 1
const C: Opening = { site: 5, degree: 3, kind: "complex" }; // shift = (5+3)%3 = 2

describe("reactiveShift", () => {
  it("is (site + degree) mod NUM_SPECIES, and always lands in range", () => {
    expect(reactiveShift(A)).toBe(1);
    expect(reactiveShift(B)).toBe(1);
    expect(reactiveShift(C)).toBe(2);
  });

  it("differs between two openings of the SAME kind at different sites -- a kind tier alone does not determine the reaction", () => {
    const narrowAtSite0: Opening = { site: 0, degree: 1, kind: "narrow" };
    const narrowAtSite4: Opening = { site: 4, degree: 1, kind: "narrow" };
    expect(reactiveShift(narrowAtSite0)).not.toBe(reactiveShift(narrowAtSite4));
  });
});

describe("reactAtOpening", () => {
  it("advances species by reactiveShift and sets shape to the opening's own kind", () => {
    expect(reactAtOpening(makeParticle("carbon", "complex"), A)).toEqual({ species: "nitrogen", shape: "narrow" });
    expect(reactAtOpening(makeParticle("sulfur", "narrow"), B)).toEqual({ species: "carbon", shape: "wide" });
    expect(reactAtOpening(makeParticle("nitrogen", "wide"), C)).toEqual({ species: "carbon", shape: "complex" });
  });

  it("never mutates the particle passed in", () => {
    const original = makeParticle("carbon", "narrow");
    const copy = { ...original };
    reactAtOpening(original, C);
    expect(original).toEqual(copy);
  });
});

describe("reactThroughPath", () => {
  it("chains reactAtOpening across a sequence of openings, each step reading off the opening alone", () => {
    // carbon -> (A) -> nitrogen, narrow -> (B) -> sulfur, wide
    expect(reactThroughPath(makeParticle("carbon", "narrow"), [A, B])).toEqual({ species: "sulfur", shape: "wide" });
    // ...-> (C) -> nitrogen, complex
    expect(reactThroughPath(makeParticle("carbon", "narrow"), [A, B, C])).toEqual({ species: "nitrogen", shape: "complex" });
  });

  it("an empty path leaves the particle exactly as given", () => {
    const p = makeParticle("sulfur", "wide");
    expect(reactThroughPath(p, [])).toEqual(p);
  });
});

describe("attemptCrossFeed", () => {
  it("reacts at `via` then accepts when at least one `into` opening fits the transformed shape", () => {
    // carbon through A -> nitrogen, narrow. A narrow particle fits any opening.
    const result = attemptCrossFeed(makeParticle("carbon", "complex"), A, [B, C]);
    expect(result.transformed).toEqual({ species: "nitrogen", shape: "narrow" });
    expect(result.accepted).toBe(true);
    expect(result.acceptingOpenings).toEqual([B, C]);
  });

  it("rejects when the transformed particle fits none of the `into` openings", () => {
    // nitrogen through C -> carbon, complex. Only a complex opening accepts a complex particle.
    const onlyNarrowAndWide = [A, B];
    const result = attemptCrossFeed(makeParticle("nitrogen", "wide"), C, onlyNarrowAndWide);
    expect(result.transformed).toEqual({ species: "carbon", shape: "complex" });
    expect(result.accepted).toBe(false);
    expect(result.acceptingOpenings).toEqual([]);
  });

  it("reports only the subset of `into` that actually fits, not all of `into`", () => {
    // sulfur through B -> carbon, wide. Fits B (wide) and C (complex) but not A (narrow).
    const result = attemptCrossFeed(makeParticle("sulfur", "narrow"), B, [A, B, C]);
    expect(result.acceptingOpenings).toEqual([B, C]);
  });
});

describe("enterableOpenings (against a real model.ts chord graph)", () => {
  // Chords (0,6), (0,3), (1,4): site 0 has degree 2 (wide); sites
  // 1, 3, 4, 6 each have degree 1 (narrow); every other site is
  // untouched (not an opening at all).
  const graph = emptyGraph();
  setEdge(graph, 0, 6, true);
  setEdge(graph, 0, 3, true);
  setEdge(graph, 1, 4, true);

  it("a narrow particle can enter through every opening this graph has", () => {
    const entries = enterableOpenings(makeParticle("carbon", "narrow"), graph);
    expect(entries.map((o) => o.site).sort((a, b) => a - b)).toEqual([0, 1, 3, 4, 6]);
  });

  it("a wide particle can only enter through the one wide (degree-2) opening", () => {
    const entries = enterableOpenings(makeParticle("carbon", "wide"), graph);
    expect(entries).toEqual([{ site: 0, degree: 2, kind: "wide" }]);
  });

  it("a complex particle can enter nowhere in a graph with no degree-3+ site", () => {
    expect(enterableOpenings(makeParticle("carbon", "complex"), graph)).toEqual([]);
  });
});
