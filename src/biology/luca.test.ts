import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "@ias/index";
import { findLucaCandidateNiches } from "./luca";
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

describe("findLucaCandidateNiches", () => {
  it("is deterministic for a given field", () => {
    const field = fieldFor(4182, true);
    const a = findLucaCandidateNiches(field);
    const b = findLucaCandidateNiches(field);
    expect(a).toEqual(b);
  });

  it("every returned candidate is durable and has channels from both systems elevated", () => {
    const field = fieldFor(4182, true);
    const candidates = findLucaCandidateNiches(field);
    expect(candidates.length).toBeGreaterThan(0);
    for (const c of candidates) {
      expect(c.stability).toBeGreaterThanOrEqual(0.5);
      expect(c.size).toBeGreaterThanOrEqual(5);
      const hasA = c.elevatedChannels.some((ch) => ch === "density" || ch === "energy");
      const hasB = c.elevatedChannels.some((ch) => ch === "cohesion" || ch === "volatility");
      expect(hasA && hasB).toBe(true);
    }
  });

  it("a world across many seeds can legitimately produce zero candidates", () => {
    // Not every seed needs to bootstrap life -- that's the whole point.
    let sawZero = false;
    for (let seed = 0; seed < 20; seed++) {
      if (findLucaCandidateNiches(fieldFor(seed)).length === 0) {
        sawZero = true;
        break;
      }
    }
    expect(sawZero).toBe(true);
  });
});

describe("evolveOneRung", () => {
  it("advances substrate -> luca exactly when a candidate niche exists", () => {
    const field = fieldFor(4182, true);
    const hasCandidates = findLucaCandidateNiches(field).length > 0;
    const result = evolveOneRung({ rung: "substrate" }, { originField: field, rng: createRng(0) });
    expect(result.rung).toBe(hasCandidates ? "luca" : "substrate");
  });

  it("leaves a world with no candidates at substrate", () => {
    // Find a seed with zero candidates first (mirrors the test above).
    let seed = 0;
    while (findLucaCandidateNiches(fieldFor(seed)).length > 0) seed++;
    const field = fieldFor(seed);
    const result = evolveOneRung({ rung: "substrate" }, { originField: field, rng: createRng(0) });
    expect(result.rung).toBe("substrate");
  });

  it("does not yet advance any rung past luca", () => {
    const field = fieldFor(4182, true);
    const result = evolveOneRung({ rung: "luca" }, { originField: field, rng: createRng(0) });
    expect(result.rung).toBe("luca");
  });
});

describe("findLucaCandidateNiches with regional stats", () => {
  it("defaults to unchanged (global-statistic) behavior when omitted", () => {
    const field = fieldFor(4182, true);
    const withoutOption = findLucaCandidateNiches(field);
    const explicitlyEmpty = findLucaCandidateNiches(field, {});
    expect(explicitlyEmpty).toEqual(withoutOption);
  });

  it("is still deterministic with regional stats on", () => {
    const field = fieldFor(4182, true);
    const a = findLucaCandidateNiches(field, { regional: { windowRadiusMultiplier: 8 } });
    const b = findLucaCandidateNiches(field, { regional: { windowRadiusMultiplier: 8 } });
    expect(a).toEqual(b);
  });

  it("can genuinely change which niches qualify relative to the global-statistic default", () => {
    // Not a claim that regional stats always finds MORE candidates
    // (narrowing the baseline can also exclude a niche that looked
    // elevated only because the global mean was dragged down elsewhere)
    // -- just that across a real sample of seeds, the two methods
    // actually disagree on at least one world, proving this isn't a
    // no-op.
    let sawDifference = false;
    for (let seed = 0; seed < 40 && !sawDifference; seed++) {
      const field = fieldFor(seed, true);
      const global = findLucaCandidateNiches(field).map((c) => c.globId).sort();
      const regional = findLucaCandidateNiches(field, { regional: { windowRadiusMultiplier: 6 } })
        .map((c) => c.globId)
        .sort();
      if (JSON.stringify(global) !== JSON.stringify(regional)) sawDifference = true;
    }
    expect(sawDifference).toBe(true);
  });
});
