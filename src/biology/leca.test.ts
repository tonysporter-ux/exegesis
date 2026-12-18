import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "@ias/index";
import { findLucaCandidateNiches } from "./luca";
import { assignCompatibilityAlleles, assignLightMetabolism, findLecaCandidateNiches } from "./leca";
import { evolveOneRung } from "./index";

function fieldFor(seed: number, mutualCoupling = false) {
  return generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution: 32,
    mutualCoupling,
    interferenceKind: "kill",
  });
}

describe("findLecaCandidateNiches", () => {
  it("is deterministic for a given field", () => {
    const field = fieldFor(4182, true);
    const a = findLecaCandidateNiches(field);
    const b = findLecaCandidateNiches(field);
    expect(a).toEqual(b);
  });

  it("every candidate's core and shell are genuinely different systems", () => {
    const field = fieldFor(4182, true);
    const candidates = findLecaCandidateNiches(field);
    for (const c of candidates) {
      expect(c.coreSystem).not.toBe(c.shellSystem);
    }
  });

  it("is a strictly harder bar than LUCA: every LECA candidate's glob is also a LUCA candidate", () => {
    const field = fieldFor(4182, true);
    const lucaIds = new Set(findLucaCandidateNiches(field).map((c) => c.globId));
    const lecaCandidates = findLecaCandidateNiches(field);
    for (const c of lecaCandidates) {
      expect(lucaIds.has(c.globId)).toBe(true);
    }
  });

  it("is harder to satisfy than LUCA across many seeds: never more LECA candidates than LUCA candidates", () => {
    for (let seed = 0; seed < 15; seed++) {
      const field = fieldFor(seed);
      const luca = findLucaCandidateNiches(field);
      const leca = findLecaCandidateNiches(field, luca);
      expect(leca.length).toBeLessThanOrEqual(luca.length);
    }
  });

  it("some worlds that reach LUCA legitimately fail to reach LECA", () => {
    let sawLucaWithoutLeca = false;
    for (let seed = 0; seed < 30; seed++) {
      const field = fieldFor(seed);
      const luca = findLucaCandidateNiches(field);
      if (luca.length === 0) continue;
      const leca = findLecaCandidateNiches(field, luca);
      if (leca.length === 0) {
        sawLucaWithoutLeca = true;
        break;
      }
    }
    expect(sawLucaWithoutLeca).toBe(true);
  });
});

describe("evolveOneRung (luca -> leca)", () => {
  it("advances luca -> leca exactly when a LECA candidate niche exists", () => {
    const field = fieldFor(4182, true);
    const hasCandidates = findLecaCandidateNiches(field).length > 0;
    const result = evolveOneRung({ rung: "luca" }, { originField: field, rng: createRng(0) });
    expect(result.rung).toBe(hasCandidates ? "leca" : "luca");
  });

  it("does not yet advance past leca", () => {
    const field = fieldFor(4182, true);
    const result = evolveOneRung({ rung: "leca" }, { originField: field, rng: createRng(0) });
    expect(result.rung).toBe("leca");
  });
});

describe("assignCompatibilityAlleles", () => {
  const candidates = [
    { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
    { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    { globId: 3, coreSystem: "A" as const, shellSystem: "B" as const },
  ];

  it("is deterministic (pure) for a given rootSeed, and does not mutate its input", () => {
    const original = candidates.map((c) => ({ ...c }));
    const a = assignCompatibilityAlleles(candidates, 42, 100);
    const b = assignCompatibilityAlleles(candidates, 42, 100);
    expect(a).toEqual(b);
    expect(candidates).toEqual(original); // input untouched
  });

  it("preserves every other field unchanged", () => {
    const result = assignCompatibilityAlleles(candidates, 42, 100);
    result.forEach((r, i) => {
      expect(r.globId).toBe(candidates[i]!.globId);
      expect(r.coreSystem).toBe(candidates[i]!.coreSystem);
      expect(r.shellSystem).toBe(candidates[i]!.shellSystem);
    });
  });

  it("assigns an allele within [0, alleleSpaceSize) to every candidate", () => {
    const result = assignCompatibilityAlleles(candidates, 7, 17);
    for (const r of result) {
      expect(r.compatibilityAllele).toBeGreaterThanOrEqual(0);
      expect(r.compatibilityAllele).toBeLessThan(17);
    }
  });

  it("a different rootSeed changes the assignment (not just a function of globId alone)", () => {
    const a = assignCompatibilityAlleles(candidates, 1, 1000);
    const b = assignCompatibilityAlleles(candidates, 2, 1000);
    expect(a.map((c) => c.compatibilityAllele)).not.toEqual(b.map((c) => c.compatibilityAllele));
  });

  it("scatters reasonably evenly across a real population of globIds (not clustered in a narrow sub-range)", () => {
    const many = Array.from({ length: 500 }, (_, i) => ({
      globId: i,
      coreSystem: "A" as const,
      shellSystem: "B" as const,
    }));
    const result = assignCompatibilityAlleles(many, 99, 10);
    const counts = new Array(10).fill(0);
    for (const r of result) counts[r.compatibilityAllele!]++;
    // With 500 draws into 10 buckets, a reasonable hash should land
    // within roughly +/-60% of the uniform expectation (50) in every
    // bucket -- not a tight statistical test, just a sanity check that
    // this isn't secretly constant or badly skewed.
    for (const count of counts) {
      expect(count).toBeGreaterThan(20);
      expect(count).toBeLessThan(80);
    }
  });
});

describe("assignLightMetabolism", () => {
  const candidates = [
    { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
    { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    { globId: 3, coreSystem: "A" as const, shellSystem: "B" as const },
  ];

  it("is deterministic (pure) for a given rootSeed, and does not mutate its input", () => {
    const original = candidates.map((c) => ({ ...c }));
    const a = assignLightMetabolism(candidates, 42);
    const b = assignLightMetabolism(candidates, 42);
    expect(a).toEqual(b);
    expect(candidates).toEqual(original);
  });

  it("preserves every other field unchanged", () => {
    const result = assignLightMetabolism(candidates, 42);
    result.forEach((r, i) => {
      expect(r.globId).toBe(candidates[i]!.globId);
      expect(r.coreSystem).toBe(candidates[i]!.coreSystem);
      expect(r.shellSystem).toBe(candidates[i]!.shellSystem);
    });
  });

  it("assigns a value within [0, 1) to every candidate", () => {
    const result = assignLightMetabolism(candidates, 7);
    for (const r of result) {
      expect(r.lightMetabolism).toBeGreaterThanOrEqual(0);
      expect(r.lightMetabolism).toBeLessThan(1);
    }
  });

  it("a different rootSeed changes the assignment", () => {
    const a = assignLightMetabolism(candidates, 1);
    const b = assignLightMetabolism(candidates, 2);
    expect(a.map((c) => c.lightMetabolism)).not.toEqual(b.map((c) => c.lightMetabolism));
  });

  it("is NOT the same sequence as assignCompatibilityAlleles for the same seed/globId (independent hash salt)", () => {
    const light = assignLightMetabolism(candidates, 42);
    const allele = assignCompatibilityAlleles(candidates, 42, 1000);
    // Compare light's [0,1) draw against allele's [0,1000) draw on the
    // same 0..1 scale -- if the two traits accidentally shared a hash
    // sequence, these would be identical for every candidate.
    const normalizedAllele = allele.map((c) => c.compatibilityAllele! / 1000);
    expect(light.map((c) => c.lightMetabolism)).not.toEqual(normalizedAllele);
  });

  it("scatters reasonably evenly across [0,1) for a real population of globIds", () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ globId: i, coreSystem: "A" as const, shellSystem: "B" as const }));
    const result = assignLightMetabolism(many, 99);
    const buckets = new Array(10).fill(0);
    for (const r of result) buckets[Math.min(9, Math.floor(r.lightMetabolism! * 10))]++;
    for (const count of buckets) {
      expect(count).toBeGreaterThan(20);
      expect(count).toBeLessThan(80);
    }
  });
});
