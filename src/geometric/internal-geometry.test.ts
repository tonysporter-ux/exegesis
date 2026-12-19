import { describe, expect, it } from "vitest";
import { emptyGraph, setEdge } from "./model";
import { intersectionCandidates, perimeterPoint, segmentIntersection, structuralLoad } from "./internal-geometry";

describe("internal geometric junction candidates", () => {
  it("detects a proper crossing without automatically bonding", () => {
    const g = emptyGraph(); setEdge(g, 0, 6, true); setEdge(g, 3, 9, true);
    const candidates = intersectionCandidates(g);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.x).toBeCloseTo(0);
    expect(candidates[0]!.y).toBeCloseTo(0);
    expect(candidates[0]!.chords).toHaveLength(2);
  });
  it("does not turn shared endpoints into internal nodes", () => {
    const g = emptyGraph(); setEdge(g, 0, 4, true); setEdge(g, 0, 8, true);
    expect(intersectionCandidates(g)).toHaveLength(0);
  });
  it("rejects collinear overlaps and endpoint touches", () => {
    expect(segmentIntersection({x:0,y:0},{x:2,y:0},{x:1,y:0},{x:3,y:0})).toBeNull();
    expect(segmentIntersection({x:0,y:0},{x:1,y:0},{x:1,y:0},{x:1,y:1})).toBeNull();
  });
  it("measures greater geometric burden for added intersecting chords", () => {
    const a = emptyGraph(); setEdge(a, 0, 6, true);
    const b = [...a] as typeof a; setEdge(b, 3, 9, true);
    expect(structuralLoad(b).total).toBeGreaterThan(structuralLoad(a).total);
    expect(structuralLoad(b).junctions).toBe(1);
  });
  it("keeps perimeter geometry on a unit circle", () => {
    for (let i=0;i<12;i++) { const p=perimeterPoint(i); expect(Math.hypot(p.x,p.y)).toBeCloseTo(1); }
  });
});
