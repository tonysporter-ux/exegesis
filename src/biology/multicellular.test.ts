import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "@ias/index";
import { findLecaCandidateNiches } from "./leca";
import { findMulticellularCandidateGroups } from "./multicellular";
import { evolveOneRung } from "./index";

function fieldFor(seed: number, resolution = 48) {
  return generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution,
    mutualCoupling: true,
    interferenceKind: "kill",
  });
}

describe("findMulticellularCandidateGroups", () => {
  it("is deterministic for a given field", () => {
    const field = fieldFor(1);
    expect(findMulticellularCandidateGroups(field)).toEqual(findMulticellularCandidateGroups(field));
  });

  it("never returns a group when there are fewer than 2 LECA niches", () => {
    for (let seed = 0; seed < 30; seed++) {
      const field = fieldFor(seed);
      const leca = findLecaCandidateNiches(field);
      if (leca.length < 2) {
        expect(findMulticellularCandidateGroups(field, leca)).toEqual([]);
      }
    }
  });

  it("every group references two distinct, real LECA candidate globs", () => {
    for (let seed = 0; seed < 30; seed++) {
      const field = fieldFor(seed);
      const leca = findLecaCandidateNiches(field);
      const lecaIds = new Set(leca.map((c) => c.globId));
      for (const g of findMulticellularCandidateGroups(field, leca)) {
        expect(g.globIdA).not.toBe(g.globIdB);
        expect(lecaIds.has(g.globIdA)).toBe(true);
        expect(lecaIds.has(g.globIdB)).toBe(true);
      }
    }
  });

  it("is harder to satisfy than LECA: some worlds that reach LECA fail to reach multicellular", () => {
    let sawLecaWithoutMulticellular = false;
    for (let seed = 0; seed < 60; seed++) {
      const field = fieldFor(seed);
      const leca = findLecaCandidateNiches(field);
      if (leca.length === 0) continue;
      if (findMulticellularCandidateGroups(field, leca).length === 0) {
        sawLecaWithoutMulticellular = true;
        break;
      }
    }
    expect(sawLecaWithoutMulticellular).toBe(true);
  });
});

describe("evolveOneRung (leca -> multicellular)", () => {
  it("advances leca -> multicellular exactly when a candidate group exists", () => {
    for (const seed of [1, 2, 3]) {
      const field = fieldFor(seed);
      const hasGroups = findMulticellularCandidateGroups(field).length > 0;
      const result = evolveOneRung({ rung: "leca" }, { originField: field, rng: createRng(0) });
      expect(result.rung).toBe(hasGroups ? "multicellular" : "leca");
    }
  });

  it("does not yet advance past multicellular", () => {
    const field = fieldFor(1);
    const result = evolveOneRung({ rung: "multicellular" }, { originField: field, rng: createRng(0) });
    expect(result.rung).toBe("multicellular");
  });
});
