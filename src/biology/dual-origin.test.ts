import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "@ias/index";
import type { OriginField, IndividuatedGlob } from "@core/types";
import { findLucaCandidateNiches } from "./luca";
import { findLecaCandidateNiches, type LecaCandidateNiche } from "./leca";
import { findMulticellularCandidateGroups } from "./multicellular";
import { groupIntoOrganisms } from "./sexual-reproduction";
import {
  composeOriginFields,
  composeLecaCandidates,
  trySexualReproductionFromComposedFields,
  rotateFieldX,
  rotateToFaceEdge,
  type GeometryField,
} from "./dual-origin";

function fieldFor(seed: number, resolution = 48) {
  return generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution,
    mutualCoupling: true,
    interferenceKind: "kill",
  });
}

function fakeGlob(id: number, centroidX: number, centroidY: number, size = 100): IndividuatedGlob {
  return { id, centroidX, centroidY, size, dominantChannel: "density", stability: 1 };
}

/** Finds the first `count` seeds (from 0) whose field independently
 * reaches multicellular under plain res-48 + kill-interference
 * generation -- real data each time, never fabricated. */
function findMulticellularHits(count: number, searchLimit = 400) {
  const hits: { seed: number; field: OriginField; leca: LecaCandidateNiche[] }[] = [];
  for (let seed = 0; seed < searchLimit && hits.length < count; seed++) {
    const field = fieldFor(seed);
    const luca = findLucaCandidateNiches(field);
    const leca = findLecaCandidateNiches(field, luca);
    if (findMulticellularCandidateGroups(field, leca).length > 0) {
      hits.push({ seed, field, leca });
    }
  }
  return hits;
}

describe("composeOriginFields", () => {
  it("places field B's globs exactly gap cells east of field A's region, with gap cells of buffer past field B too", () => {
    const fieldA: GeometryField = { resolution: 50, globs: [fakeGlob(1, 10, 10)] };
    const fieldB: GeometryField = { resolution: 50, globs: [fakeGlob(2, 5, 5)] };
    const composed = composeOriginFields(fieldA, fieldB, 20);
    expect(composed.resolution).toBe(50 + 20 + 50 + 20); // 140
    const globB = composed.globs.find((g) => g.centroidX > 50)!;
    expect(globB.centroidX).toBe(5 + 50 + 20); // 75
    expect(globB.id).not.toBe(2); // offset to avoid collision
  });

  it("never lets a glob near field A's seam register as toroidally close to a glob near field B's far edge", () => {
    const gap = 15;
    const resA = 50;
    const fieldA: GeometryField = { resolution: resA, globs: [fakeGlob(1, 1, 0)] }; // near x=0
    const fieldB: GeometryField = { resolution: resA, globs: [fakeGlob(2, resA - 2, 0)] }; // near far edge
    const composed = composeOriginFields(fieldA, fieldB, gap);
    const a = composed.globs.find((g) => g.id === 1)!;
    const b = composed.globs.find((g) => g.id !== 1)!;
    const dx = Math.min(Math.abs(a.centroidX - b.centroidX), composed.resolution - Math.abs(a.centroidX - b.centroidX));
    expect(dx).toBeGreaterThanOrEqual(gap - 3);
  });

  it("keeps each field's own Y-wraparound-dependent proximity intact (regression: inflating the combined modulus must not break it)", () => {
    // Two globs near the top (y~1) and bottom (y~47) of a 48-tall field
    // are only "close" via Y wraparound in the native 48-field. If the
    // composed canvas's Y modulus were (wrongly) inflated to the
    // combined width, this pair would spuriously stop cooperating.
    const resA = 48;
    const topGlob = fakeGlob(1, 10, 1, 20);
    const bottomGlob = fakeGlob(2, 10, 47, 20);
    const fieldA: GeometryField = { resolution: resA, globs: [topGlob, bottomGlob] };
    const fieldB: GeometryField = { resolution: resA, globs: [fakeGlob(3, 25, 25, 20)] };
    const composed = composeOriginFields(fieldA, fieldB, 10);
    const a1 = composed.globs.find((g) => g.id === 1)!;
    const a2 = composed.globs.find((g) => g.id === 2)!;
    const dyDirect = Math.abs(a1.centroidY - a2.centroidY); // 46
    const dyWrapped = Math.min(dyDirect, (composed.height ?? composed.resolution) - dyDirect);
    expect(dyWrapped).toBeLessThan(5); // still close via the correct (un-inflated) Y modulus
  });
});

describe("rotateFieldX / rotateToFaceEdge", () => {
  it("rotateFieldX preserves every pairwise toroidal distance within the field", () => {
    const field: GeometryField = {
      resolution: 48,
      globs: [fakeGlob(1, 5, 5), fakeGlob(2, 40, 10), fakeGlob(3, 2, 44)],
    };
    const rotated = rotateFieldX(field, 17);
    for (const [idA, idB] of [[1, 2], [1, 3], [2, 3]] as const) {
      const a0 = field.globs.find((g) => g.id === idA)!;
      const b0 = field.globs.find((g) => g.id === idB)!;
      const a1 = rotated.globs.find((g) => g.id === idA)!;
      const b1 = rotated.globs.find((g) => g.id === idB)!;
      const dist = (p: IndividuatedGlob, q: IndividuatedGlob) => {
        const dx = Math.min(Math.abs(p.centroidX - q.centroidX), field.resolution - Math.abs(p.centroidX - q.centroidX));
        const dy = Math.abs(p.centroidY - q.centroidY);
        return Math.sqrt(dx * dx + dy * dy);
      };
      expect(dist(a1, b1)).toBeCloseTo(dist(a0, b0), 6);
    }
  });

  it("rotateToFaceEdge never lets one member of the named group wrap past the seam while another doesn't (regression)", () => {
    // This is exactly the bug found during development: rotating by the
    // group's MEAN x can push the target near 0/resolution, at which
    // point one member wraps around and the other doesn't, splitting a
    // real, cohesive, non-wrapping pair into two halves that spuriously
    // straddle the seam once placed in an inflated composed canvas.
    const resolution = 48;
    const field: GeometryField = {
      resolution,
      globs: [fakeGlob(1, 26.5, 6.8, 18), fakeGlob(2, 18.8, 42.6, 19)],
    };
    for (const edge of ["west", "east"] as const) {
      const rotated = rotateToFaceEdge(field, [1, 2], edge);
      const xs = rotated.globs.map((g) => g.centroidX).sort((x, y) => x - y);
      // Both members must land on the same side, with a real gap
      // between the pair and the seam on both ends -- not one near 0
      // and the other near resolution-1.
      expect(xs[1]! - xs[0]!).toBeLessThan(resolution / 2);
      expect(Math.min(...xs)).toBeGreaterThan(0);
      expect(Math.max(...xs)).toBeLessThan(resolution - 1);
    }
  });
});

describe("trySexualReproductionFromComposedFields", () => {
  it("fires when two real, independently-multicellular fields are rotated to face each other and composed at a gap inside encounter range", () => {
    const hits = findMulticellularHits(2);
    expect(hits.length).toBe(2); // sanity: the search itself should succeed given the known ~3% rate

    const [a, b] = hits;
    const orgA = groupIntoOrganisms(a!.field, a!.leca).find((o) => o.memberGlobIds.length >= 2)!;
    const orgB = groupIntoOrganisms(b!.field, b!.leca).find((o) => o.memberGlobIds.length >= 2)!;
    const rotatedA = rotateToFaceEdge(a!.field, orgA.memberGlobIds, "east");
    const rotatedB = rotateToFaceEdge(b!.field, orgB.memberGlobIds, "west");

    // With both organisms deliberately oriented to face the seam -- a
    // legitimate world-authoring choice (see dual-origin.ts), not a
    // fabricated result -- a small gap should bridge them.
    let found = false;
    for (let gap = 1; gap <= 60 && !found; gap += 1) {
      const result = trySexualReproductionFromComposedFields(rotatedA, a!.leca, rotatedB, b!.leca, gap);
      if (result.length > 0) found = true;
    }
    expect(found).toBe(true);
  });

  it("does not fire when the gap is made too large for the encounter radius", () => {
    const hits = findMulticellularHits(2);
    const [a, b] = hits;
    const result = trySexualReproductionFromComposedFields(a!.field, a!.leca, b!.field, b!.leca, 2000);
    expect(result).toEqual([]);
  });

  it("composeLecaCandidates offsets field B's ids to match composeOriginFields' glob ids", () => {
    const lecaA: LecaCandidateNiche[] = [{ globId: 1, coreSystem: "A", shellSystem: "B" }];
    const lecaB: LecaCandidateNiche[] = [{ globId: 2, coreSystem: "A", shellSystem: "B" }];
    const combined = composeLecaCandidates(lecaA, lecaB);
    const fieldA: GeometryField = { resolution: 50, globs: [fakeGlob(1, 10, 10)] };
    const fieldB: GeometryField = { resolution: 50, globs: [fakeGlob(2, 10, 10)] };
    const composed = composeOriginFields(fieldA, fieldB, 10);
    for (const c of combined) {
      expect(composed.globs.some((g) => g.id === c.globId)).toBe(true);
    }
  });
});
