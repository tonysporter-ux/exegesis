import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "@ias/index";
import { findLecaCandidateNiches } from "./leca";
import { findLucaCandidateNiches } from "./luca";
import { findSexualReproductionCandidates, groupIntoOrganisms } from "./sexual-reproduction";
import { checkSapience } from "./sapience";
import { evolveOneRung } from "./index";

// Same real-world construction every multigen survey script in this
// project uses (resolution 70, mutualCoupling true, interferenceKind
// "kill", a dedicated 2-zone originZones split) -- not a blind search,
// the same fixture convention reproduction.test.ts already established
// for exactly this reason (a blind search for a real sexual-
// reproduction world is slow and almost never hits without these
// generation options).
function fieldFor(seed: number) {
  return generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution: 70,
    mutualCoupling: true,
    interferenceKind: "kill",
    originZones: { count: 2, margin: 5 },
  });
}

describe("checkSapience", () => {
  it("is deterministic for a given field", () => {
    const field = fieldFor(235);
    expect(checkSapience(field)).toEqual(checkSapience(field));
  });

  it("reports growth honestly: seed 235 starts at 2 organisms and real reproduction grows it to 3", () => {
    // Confirmed directly against this project's own 103-seed multigen
    // survey (scripts/multigen-offset-past-winner-results.json) before
    // writing this test, not assumed.
    const field = fieldFor(235);
    const result = checkSapience(field);
    expect(result.startingOrganismCount).toBe(2);
    expect(result.finalOrganismCount).toBe(3);
    expect(result.reached).toBe(true);
  });

  it("does NOT credit pre-existing structure as sapience: seed 2723 starts at 3 organisms and stays at 3 with no net growth", () => {
    // This is the exact case that caught a real design flaw before
    // shipping: an earlier version of this module used a fixed ">= 3
    // organisms" bar, which this seed would have wrongly satisfied
    // from its starting structure alone, with zero reproduction having
    // added anything (docs/ARCHITECTURE.md has the full writeup).
    const field = fieldFor(2723);
    const result = checkSapience(field);
    expect(result.startingOrganismCount).toBe(3);
    expect(result.finalOrganismCount).toBe(3);
    expect(result.reached).toBe(false);
  });

  it("a world whose organism count never changes is never reached", () => {
    // seed 229: stays flat at 2 organisms for the full survey window.
    const field = fieldFor(229);
    const result = checkSapience(field);
    expect(result.finalOrganismCount).toBe(result.startingOrganismCount);
    expect(result.reached).toBe(false);
  });

  it("a world that collapses to one organism is never reached", () => {
    // seed 1731: collapses from 2 organisms to 1 within 2 generations.
    const field = fieldFor(1731);
    const result = checkSapience(field);
    expect(result.finalOrganismCount).toBeLessThan(result.startingOrganismCount);
    expect(result.reached).toBe(false);
  });

  it("starting organism count always matches real groupIntoOrganisms on the original field", () => {
    for (const seed of [235, 2723, 229, 1731]) {
      const field = fieldFor(seed);
      const leca = findLecaCandidateNiches(field, findLucaCandidateNiches(field));
      const organisms = groupIntoOrganisms(field, leca).filter((o) => o.memberGlobIds.length >= 2);
      expect(checkSapience(field).startingOrganismCount).toBe(organisms.length);
    }
  });

  it("never runs reproduction at all for a world with no sexual-reproduction candidates (defensive: startingCount === finalCount, zero generations run)", () => {
    for (let seed = 0; seed < 30; seed++) {
      const field = fieldFor(seed);
      const leca = findLecaCandidateNiches(field, findLucaCandidateNiches(field));
      if (findSexualReproductionCandidates(field, leca).length > 0) continue;
      const result = checkSapience(field);
      expect(result.generationsRun).toBe(0);
      expect(result.finalOrganismCount).toBe(result.startingOrganismCount);
      expect(result.reached).toBe(false);
    }
  });
});

describe("evolveOneRung (sexual-reproduction -> sapience)", () => {
  it("advances exactly when checkSapience reports growth", () => {
    for (const seed of [235, 2723, 229, 1731]) {
      const field = fieldFor(seed);
      const result = evolveOneRung({ rung: "sexual-reproduction" }, { originField: field, rng: createRng(0) });
      const expected = checkSapience(field).reached ? "sapience" : "sexual-reproduction";
      expect(result.rung).toBe(expected);
    }
  });

  it("does not yet advance past sapience", () => {
    const field = fieldFor(235);
    const result = evolveOneRung({ rung: "sapience" }, { originField: field, rng: createRng(0) });
    expect(result.rung).toBe("sapience");
  });
});
