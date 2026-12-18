import { describe, expect, it } from "vitest";
import type { IndividuatedGlob } from "@core/types";
import { createRng } from "@core/rng";
import { generateOriginField } from "@ias/index";
import { findLecaCandidateNiches, type LecaCandidateNiche } from "./leca";
import { findMulticellularCandidateGroups } from "./multicellular";
import { findSexualReproductionCandidates, groupIntoOrganisms } from "./sexual-reproduction";
import { evolveOneRung } from "./index";

function glob(id: number, centroidX: number, centroidY: number, size: number): IndividuatedGlob {
  return { id, centroidX, centroidY, size, dominantChannel: "density", stability: 0.9 };
}

function leca(globId: number, allele?: number): LecaCandidateNiche {
  return { globId, coreSystem: "A", shellSystem: "B", ...(allele !== undefined ? { compatibilityAllele: allele } : {}) };
}

function fieldFor(seed: number, resolution = 48) {
  return generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution,
    mutualCoupling: true,
    interferenceKind: "kill",
  });
}

describe("findSexualReproductionCandidates", () => {
  it("is deterministic for a given field", () => {
    const field = fieldFor(1);
    expect(findSexualReproductionCandidates(field)).toEqual(findSexualReproductionCandidates(field));
  });

  it("never returns a candidate for a world with fewer than two multicellular organisms", () => {
    for (let seed = 0; seed < 80; seed++) {
      const field = fieldFor(seed);
      const leca = findLecaCandidateNiches(field);
      const multicellular = findMulticellularCandidateGroups(field, leca);
      if (multicellular.length === 0) {
        // Not even one multicellular organism -- definitely can't have two.
        expect(findSexualReproductionCandidates(field, leca)).toEqual([]);
      }
    }
  });

  it("every candidate's two organisms are genuinely disjoint (no shared glob)", () => {
    for (let seed = 0; seed < 80; seed++) {
      const field = fieldFor(seed);
      for (const c of findSexualReproductionCandidates(field)) {
        const a = new Set(c.organismA.memberGlobIds);
        const overlap = c.organismB.memberGlobIds.some((id) => a.has(id));
        expect(overlap).toBe(false);
      }
    }
  });

  it("is harder to satisfy than multicellular: some multicellular worlds fail it", () => {
    let sawMulticellularWithoutSexualReproduction = false;
    for (let seed = 0; seed < 150; seed++) {
      const field = fieldFor(seed);
      const leca = findLecaCandidateNiches(field);
      if (findMulticellularCandidateGroups(field, leca).length === 0) continue;
      if (findSexualReproductionCandidates(field, leca).length === 0) {
        sawMulticellularWithoutSexualReproduction = true;
        break;
      }
    }
    expect(sawMulticellularWithoutSexualReproduction).toBe(true);
  });
});

describe("evolveOneRung (multicellular -> sexual-reproduction)", () => {
  it("advances exactly when a candidate pair of organisms exists", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const field = fieldFor(seed);
      const hasCandidates = findSexualReproductionCandidates(field).length > 0;
      const result = evolveOneRung({ rung: "multicellular" }, { originField: field, rng: createRng(0) });
      expect(result.rung).toBe(hasCandidates ? "sexual-reproduction" : "multicellular");
    }
  });

  // sexual-reproduction -> sapience's own criterion (checkSapience,
  // sapience.ts) is exercised in sapience.test.ts; this file stays
  // focused on findSexualReproductionCandidates and the rung before it.
});

describe("groupIntoOrganisms compatibilityGate", () => {
  // Two globs well within proximity range of each other (same
  // threshold groupIntoOrganisms always used -- size 10 -> radius
  // ~1.78, so PROXIMITY_RADII_MULTIPLIER*2*radius is comfortably over
  // a distance of 2).
  const globs = [glob(1, 10, 10, 10), glob(2, 12, 10, 10)];
  const field = { resolution: 100, globs };

  it("omitted (default): byte-identical to not passing options at all -- touching members always union regardless of allele", () => {
    const candidates = [leca(1, 1), leca(2, 2)];
    const withDefault = groupIntoOrganisms(field, candidates);
    const withExplicitOff = groupIntoOrganisms(field, candidates, { compatibilityGate: false });
    const withNoOptionsArg = groupIntoOrganisms(field, candidates, {});
    expect(withDefault).toEqual(withExplicitOff);
    expect(withDefault).toEqual(withNoOptionsArg);
    expect(withDefault).toEqual([{ memberGlobIds: [1, 2] }]);
  });

  it("compatibilityGate on, matching alleles: still unions (same as gate off)", () => {
    const candidates = [leca(1, 5), leca(2, 5)];
    const result = groupIntoOrganisms(field, candidates, { compatibilityGate: true });
    expect(result).toEqual([{ memberGlobIds: [1, 2] }]);
  });

  it("compatibilityGate on, mismatched alleles: stays as two separate organisms despite being in proximity range", () => {
    const candidates = [leca(1, 5), leca(2, 7)];
    const gated = groupIntoOrganisms(field, candidates, { compatibilityGate: true });
    const ungated = groupIntoOrganisms(field, candidates, { compatibilityGate: false });
    // Without the gate, proximity alone unions them.
    expect(ungated).toEqual([{ memberGlobIds: [1, 2] }]);
    // With the gate, the mismatched allele blocks the union -- two
    // singleton organisms, not one pair.
    expect(gated).toHaveLength(2);
    expect(gated.map((o) => o.memberGlobIds)).toEqual(
      expect.arrayContaining([[1], [2]]),
    );
  });

  it("compatibilityGate on, missing allele data: never blocks a union (permissive default for partial data)", () => {
    const candidates = [leca(1, 5), leca(2)]; // second candidate has no allele at all
    const gated = groupIntoOrganisms(field, candidates, { compatibilityGate: true });
    expect(gated).toEqual([{ memberGlobIds: [1, 2] }]);
  });
});
