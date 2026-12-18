import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "@ias/index";
import { findLucaCandidateNiches } from "./luca";
import { findLecaCandidateNiches } from "./leca";
import { findSexualReproductionCandidates } from "./sexual-reproduction";
import { produceOffspring, feedbackOffspring } from "./reproduction";
import { toroidalMidpoint, toroidalDistance, toroidalReflect } from "./multicellular";
import { groupIntoOrganisms } from "./sexual-reproduction";

// A plain (no originZones/dispersalEvent) field almost never reaches
// sexual reproduction -- searching for one blindly took 2000+ seeds
// and 200+ seconds in an earlier version of this test. Seed 2723 with
// originZones is a confirmed, already-documented hit (see
// docs/ARCHITECTURE.md's biodiversity-survey section), so use it
// directly: a single known field, not a blind per-seed search.
function realEncounter() {
  const resolution = 70;
  const seed = 2723;
  const field = generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution,
    mutualCoupling: true,
    interferenceKind: "kill",
    originZones: { count: 2, margin: 5 },
  });
  const lucaC = findLucaCandidateNiches(field);
  const lecaC = findLecaCandidateNiches(field, lucaC);
  const candidates = findSexualReproductionCandidates(field, lecaC);
  return candidates.length > 0 ? { seed, field, lecaC, candidate: candidates[0]! } : undefined;
}

describe("produceOffspring", () => {
  it("is deterministic for a given encounter", () => {
    const found = realEncounter();
    expect(found).toBeDefined();
    const { field, lecaC, candidate } = found!;
    const a = produceOffspring(candidate, field, lecaC);
    const b = produceOffspring(candidate, field, lecaC);
    expect(a).toEqual(b);
  });

  it("derives offspring from the actual closest niche pair, not organism-wide averages", () => {
    // Synthetic: organism A has two niches, one much closer to organism
    // B than the other. The offspring must be built from the CLOSE
    // niche (id 2), not from organism A's average position or its
    // other, far-away niche (id 1).
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 0, centroidY: 0, size: 10, dominantChannel: "density" as const, stability: 0.5 },
        { id: 2, centroidX: 40, centroidY: 50, size: 10, dominantChannel: "density" as const, stability: 0.5 },
        { id: 3, centroidX: 45, centroidY: 50, size: 10, dominantChannel: "cohesion" as const, stability: 0.9 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 3, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = {
      organismA: { memberGlobIds: [1, 2] },
      organismB: { memberGlobIds: [3] },
      distance: 5,
    };
    const offspring = produceOffspring(candidate, field, lecaC);
    expect(offspring.parentNicheIds).toEqual([2, 3]);
    expect(offspring.parentNicheIds).not.toContain(1);
  });

  it("picks the larger contact niche's core system, not a fixed side", () => {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.7 },
        { id: 2, centroidX: 15, centroidY: 10, size: 5, dominantChannel: "volatility" as const, stability: 0.7 },
      ],
    };
    const bWins = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 5 };
    // glob 1 (size 30) is bigger than glob 2 (size 5) -- its core (A)
    // should win even though it's "organism A" vs "organism B" by label.
    expect(produceOffspring(candidate, field, bWins).coreSystem).toBe("A");

    // Flip which glob is bigger; the winning core system should flip too
    // -- this isn't "organismA always wins", it's "larger niche wins".
    const flippedField = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 5, dominantChannel: "energy" as const, stability: 0.7 },
        { id: 2, centroidX: 15, centroidY: 10, size: 30, dominantChannel: "volatility" as const, stability: 0.7 },
      ],
    };
    expect(produceOffspring(candidate, flippedField, bWins).coreSystem).toBe("B");
  });

  it("averages size and stability from the two contact niches", () => {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 20, dominantChannel: "energy" as const, stability: 0.6 },
        { id: 2, centroidX: 15, centroidY: 10, size: 40, dominantChannel: "energy" as const, stability: 1.0 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "A" as const, shellSystem: "B" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 5 };
    const offspring = produceOffspring(candidate, field, lecaC);
    expect(offspring.size).toBeCloseTo(30);
    expect(offspring.stability).toBeCloseTo(0.8);
  });

  it("places the offspring at the real toroidal midpoint of its parents, handling wraparound", () => {
    // x=2 and x=98 on a 100-wide grid are 4 apart going around the
    // edge, with the true midpoint at x=0 (wrapped), not x=50 (naive).
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 2, centroidY: 10, size: 10, dominantChannel: "energy" as const, stability: 0.7 },
        { id: 2, centroidX: 98, centroidY: 10, size: 10, dominantChannel: "energy" as const, stability: 0.7 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "A" as const, shellSystem: "B" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 4 };
    const offspring = produceOffspring(candidate, field, lecaC);
    expect(offspring.x).toBeCloseTo(0);
    expect(offspring.y).toBeCloseTo(10);
  });

  it("throws if the candidate's organisms share no niche pair with LECA data", () => {
    const field = {
      resolution: 100,
      globs: [{ id: 1, centroidX: 10, centroidY: 10, size: 10, dominantChannel: "energy" as const, stability: 0.7 }],
    };
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [] }, distance: 0 };
    expect(() => produceOffspring(candidate, field, [])).toThrow();
  });
});

describe("toroidalMidpoint", () => {
  it("matches the naive midpoint when there's no wraparound involved", () => {
    expect(toroidalMidpoint(10, 20, 30, 40, 100)).toEqual({ x: 20, y: 30 });
  });

  it("wraps correctly when the short path crosses the edge", () => {
    const { x, y } = toroidalMidpoint(2, 5, 98, 5, 100);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(5);
  });
});

describe("feedbackOffspring", () => {
  function syntheticSetup() {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 20, dominantChannel: "energy" as const, stability: 0.8 },
        { id: 5, centroidX: 15, centroidY: 10, size: 10, dominantChannel: "energy" as const, stability: 0.6 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 5, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [5] }, distance: 5 };
    const offspring = produceOffspring(candidate, field, lecaC);
    return { field, lecaC, offspring };
  }

  it("does not mutate the original field or LECA list", () => {
    const { field, lecaC, offspring } = syntheticSetup();
    const originalGlobCount = field.globs.length;
    const originalLecaCount = lecaC.length;
    feedbackOffspring(field, lecaC, offspring);
    expect(field.globs.length).toBe(originalGlobCount);
    expect(lecaC.length).toBe(originalLecaCount);
  });

  it("assigns a fresh glob id one past the current max, even when ids aren't contiguous", () => {
    const { field, lecaC, offspring } = syntheticSetup(); // ids are 1 and 5
    const { newGlobId } = feedbackOffspring(field, lecaC, offspring);
    expect(newGlobId).toBe(6);
  });

  it("appends exactly one new glob and one new LECA candidate, with matching ids and coreSystem", () => {
    const { field, lecaC, offspring } = syntheticSetup();
    const result = feedbackOffspring(field, lecaC, offspring);
    expect(result.field.globs.length).toBe(field.globs.length + 1);
    expect(result.lecaCandidates.length).toBe(lecaC.length + 1);

    const newGlob = result.field.globs.find((g) => g.id === result.newGlobId)!;
    const newLeca = result.lecaCandidates.find((c) => c.globId === result.newGlobId)!;
    expect(newGlob.centroidX).toBeCloseTo(offspring.x);
    expect(newGlob.centroidY).toBeCloseTo(offspring.y);
    expect(newGlob.size).toBeCloseTo(offspring.size);
    expect(newGlob.stability).toBeCloseTo(offspring.stability);
    expect(newLeca.coreSystem).toBe(offspring.coreSystem);
    // every real LECA niche has coreSystem !== shellSystem by construction
    // (see leca.ts) -- the synthetic offspring niche must match that shape.
    expect(newLeca.shellSystem).not.toBe(newLeca.coreSystem);
  });

  it("is deterministic", () => {
    const { field, lecaC, offspring } = syntheticSetup();
    const a = feedbackOffspring(field, lecaC, offspring);
    const b = feedbackOffspring(field, lecaC, offspring);
    expect(a).toEqual(b);
  });

  it("the offspring can end up within proximity range of its own parents, re-joining them into one organism via the ordinary grouping rule", () => {
    // Parents close enough that the midpoint offspring (placed right
    // between them) falls within PROXIMITY_RADII_MULTIPLIER of both --
    // this isn't assumed, it's checked directly via groupIntoOrganisms
    // using the exact same rule multicellular.ts/sexual-reproduction.ts
    // use everywhere else.
    const { field, lecaC, offspring } = syntheticSetup();
    const result = feedbackOffspring(field, lecaC, offspring);
    const organisms = groupIntoOrganisms(result.field, result.lecaCandidates);
    const groupWithOffspring = organisms.find((o) => o.memberGlobIds.includes(result.newGlobId));
    expect(groupWithOffspring).toBeDefined();
    expect(groupWithOffspring!.memberGlobIds.length).toBeGreaterThanOrEqual(2);
  });

  it("the augmented field's new glob is a genuinely new object, geometrically reachable via toroidalDistance like any real glob", () => {
    const { field, lecaC, offspring } = syntheticSetup();
    const result = feedbackOffspring(field, lecaC, offspring);
    const newGlob = result.field.globs.find((g) => g.id === result.newGlobId)!;
    const distanceToParentA = toroidalDistance(newGlob.centroidX, newGlob.centroidY, 10, 10, field.resolution);
    expect(Number.isFinite(distanceToParentA)).toBe(true);
    expect(distanceToParentA).toBeGreaterThan(0);
  });

  it("when the offspring carries a compatibilityAllele, the new LECA candidate carries the same value; when it doesn't, the field stays exactly as before this trait existed", () => {
    const { field, lecaC, offspring } = syntheticSetup();
    const withoutAllele = feedbackOffspring(field, lecaC, offspring);
    const newLecaWithout = withoutAllele.lecaCandidates.find((c) => c.globId === withoutAllele.newGlobId)!;
    expect(newLecaWithout.compatibilityAllele).toBeUndefined();

    const withAllele = feedbackOffspring(field, lecaC, { ...offspring, compatibilityAllele: 42 });
    const newLecaWith = withAllele.lecaCandidates.find((c) => c.globId === withAllele.newGlobId)!;
    expect(newLecaWith.compatibilityAllele).toBe(42);
  });

  it("same carry-through for lightMetabolism: present when the offspring has it, absent when it doesn't", () => {
    const { field, lecaC, offspring } = syntheticSetup();
    const without = feedbackOffspring(field, lecaC, offspring);
    const newLecaWithout = without.lecaCandidates.find((c) => c.globId === without.newGlobId)!;
    expect(newLecaWithout.lightMetabolism).toBeUndefined();

    const withLight = feedbackOffspring(field, lecaC, { ...offspring, lightMetabolism: 0.63 });
    const newLecaWith = withLight.lecaCandidates.find((c) => c.globId === withLight.newGlobId)!;
    expect(newLecaWith.lightMetabolism).toBe(0.63);
  });
});

describe("toroidalReflect", () => {
  it("places b at the midpoint of a and the result (no wraparound)", () => {
    const { x, y } = toroidalReflect(10, 10, 20, 10, 100);
    // b (20,10) reflects a (10,10): result should be at (30,10), with
    // b exactly midway between a and the result.
    expect(x).toBeCloseTo(30);
    expect(y).toBeCloseTo(10);
    expect(toroidalMidpoint(10, 10, x, y, 100)).toEqual({ x: 20, y: 10 });
  });

  it("wraps correctly when reflecting across a torus edge", () => {
    // a at x=95, b at x=5 on a 100-wide grid: shortest path a->b is
    // +10 (via wraparound), so the reflection should land at x=15,
    // not at x=-85 or some unwrapped value.
    const { x, y } = toroidalReflect(95, 10, 5, 10, 100);
    expect(x).toBeCloseTo(15);
    expect(y).toBeCloseTo(10);
  });
});

describe("produceOffspring with placement: offset-past-winner", () => {
  it("places the offspring farther from both parents than the midpoint would, on the winner's far side", () => {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 10, dominantChannel: "energy" as const, stability: 0.7 }, // loser (smaller)
        { id: 2, centroidX: 20, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.7 }, // winner (larger)
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };

    const midpoint = produceOffspring(candidate, field, lecaC, { placement: "midpoint" });
    const offset = produceOffspring(candidate, field, lecaC, { placement: "offset-past-winner" });

    expect(midpoint.x).toBeCloseTo(15);
    // Offset reflects the loser (x=10) through the winner (x=20) -> x=30.
    expect(offset.x).toBeCloseTo(30);

    const distMidpointToLoser = toroidalDistance(midpoint.x, midpoint.y, 10, 10, 100);
    const distOffsetToLoser = toroidalDistance(offset.x, offset.y, 10, 10, 100);
    const distOffsetToWinner = toroidalDistance(offset.x, offset.y, 20, 10, 100);
    expect(distOffsetToLoser).toBeGreaterThan(distMidpointToLoser);
    expect(distOffsetToWinner).toBeGreaterThan(0);
  });

  it("still inherits size, stability, and coreSystem the same way as midpoint placement -- only position changes", () => {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 10, dominantChannel: "energy" as const, stability: 0.6 },
        { id: 2, centroidX: 20, centroidY: 10, size: 30, dominantChannel: "volatility" as const, stability: 0.9 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };

    const midpoint = produceOffspring(candidate, field, lecaC, { placement: "midpoint" });
    const offset = produceOffspring(candidate, field, lecaC, { placement: "offset-past-winner" });

    expect(offset.size).toBeCloseTo(midpoint.size);
    expect(offset.stability).toBeCloseTo(midpoint.stability);
    expect(offset.coreSystem).toBe(midpoint.coreSystem);
    expect(offset.dominantChannel).toBe(midpoint.dominantChannel);
    expect(offset.x).not.toBeCloseTo(midpoint.x);
  });

  it("omitting options keeps the existing default (midpoint) behavior exactly", () => {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 10, dominantChannel: "energy" as const, stability: 0.6 },
        { id: 2, centroidX: 20, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.9 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };

    const withoutOptions = produceOffspring(candidate, field, lecaC);
    const withExplicitMidpoint = produceOffspring(candidate, field, lecaC, { placement: "midpoint" });
    expect(withoutOptions).toEqual(withExplicitMidpoint);
  });
});

describe("produceOffspring with genetics (real diversity / mutation)", () => {
  function geneticsSetup() {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.8 },
        { id: 2, centroidX: 20, centroidY: 10, size: 10, dominantChannel: "volatility" as const, stability: 0.4 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };
    return { field, lecaC, candidate };
  }

  it("omitting genetics keeps the exact original deterministic behavior", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    const withoutGenetics = produceOffspring(candidate, field, lecaC);
    expect(withoutGenetics.size).toBeCloseTo(20); // plain average of 30 and 10
    expect(withoutGenetics.coreSystem).toBe("A"); // larger (30) always wins deterministically
  });

  it("is deterministic for a given rng seed -- same seed, same offspring, every time", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    const a = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(42) } });
    const b = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(42) } });
    expect(a).toEqual(b);
  });

  it("different rng seeds from the SAME two parents produce genuinely different offspring -- real diversity", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    const results = new Set<string>();
    for (let seed = 0; seed < 30; seed++) {
      const offspring = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(seed) } });
      results.add(`${offspring.size.toFixed(3)}|${offspring.stability.toFixed(3)}|${offspring.coreSystem}`);
    }
    // 30 different seeds should not all collapse to the same offspring --
    // this is the core claim (diversity), checked directly, not assumed.
    expect(results.size).toBeGreaterThan(5);
  });

  it("coreSystem inheritance is probabilistic, weighted by real parent size, not always the larger parent", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    // parent A (size 30) vs parent B (size 10): expected P(A wins) = 30/40 = 0.75.
    let aWins = 0;
    const trials = 400;
    for (let seed = 0; seed < trials; seed++) {
      const offspring = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(seed) } });
      if (offspring.coreSystem === "A") aWins++;
    }
    const rate = aWins / trials;
    // Both that it's NOT deterministic (not 100%) and that it's in the
    // right ballpark of the size-weighted probability (0.75), not some
    // other arbitrary value like 0.5.
    expect(rate).toBeLessThan(1);
    expect(rate).toBeGreaterThan(0);
    expect(rate).toBeGreaterThan(0.6);
    expect(rate).toBeLessThan(0.9);
  });

  it("size and stability stay within sane bounds despite mutation", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    for (let seed = 0; seed < 100; seed++) {
      const offspring = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(seed) } });
      expect(offspring.size).toBeGreaterThanOrEqual(1);
      expect(offspring.stability).toBeGreaterThanOrEqual(0);
      expect(offspring.stability).toBeLessThanOrEqual(1);
    }
  });

  it("a larger mutationMagnitude produces more size variance than a smaller one", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    const sizesAt = (mutationMagnitude: number) => {
      const sizes: number[] = [];
      for (let seed = 0; seed < 50; seed++) {
        sizes.push(produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(seed), mutationMagnitude } }).size);
      }
      return sizes;
    };
    const variance = (xs: number[]) => {
      const m = xs.reduce((a, b) => a + b, 0) / xs.length;
      return xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length;
    };
    expect(variance(sizesAt(0.4))).toBeGreaterThan(variance(sizesAt(0.02)));
  });

  it("placement (offset-past-winner) is unaffected by genetics mode -- position stays geometric, not random", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    const a = produceOffspring(candidate, field, lecaC, { placement: "offset-past-winner", genetics: { rng: createRng(1) } });
    const b = produceOffspring(candidate, field, lecaC, { placement: "offset-past-winner", genetics: { rng: createRng(2) } });
    // Different rng seeds change traits but must NOT change position --
    // placement stays deterministic/geometric regardless of genetics.
    expect(a.x).toBeCloseTo(b.x);
    expect(a.y).toBeCloseTo(b.y);
  });
});

describe("produceOffspring with genetics.inheritance: \"discrete\" (real Mendelian-style inheritance)", () => {
  function geneticsSetup() {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.8 },
        { id: 2, centroidX: 20, centroidY: 10, size: 10, dominantChannel: "volatility" as const, stability: 0.4 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };
    return { field, lecaC, candidate };
  }

  it("without a mutation event, each trait is an EXACT copy of ONE parent's value, never a blend of both -- but size and stability assort independently, so they can come from different parents", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    for (let seed = 0; seed < 200; seed++) {
      const offspring = produceOffspring(candidate, field, lecaC, {
        genetics: { rng: createRng(seed), inheritance: "discrete", mutationRate: 0 }, // mutation off entirely
      });
      // Each trait, independently, is exactly one parent's value --
      // never something in between like 20 (the blend of 30 and 10).
      expect([30, 10]).toContain(offspring.size);
      expect([0.8, 0.4]).toContain(offspring.stability);
    }
  });

  it("with mutationRate: 0, repeated runs across many seeds never produce a value between the two parents", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    const sizes = new Set<number>();
    for (let seed = 0; seed < 100; seed++) {
      sizes.add(produceOffspring(candidate, field, lecaC, {
        genetics: { rng: createRng(seed), inheritance: "discrete", mutationRate: 0 },
      }).size);
    }
    // Only the two parent values ever appear -- no blended average (20).
    expect(sizes).toEqual(new Set([30, 10]));
  });

  it("mutationRate: 1 (every trait always mutates) perturbs every offspring away from both exact parent values", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    for (let seed = 0; seed < 50; seed++) {
      const offspring = produceOffspring(candidate, field, lecaC, {
        genetics: { rng: createRng(seed), inheritance: "discrete", mutationRate: 1 },
      });
      expect(offspring.size).not.toBe(30);
      expect(offspring.size).not.toBe(10);
    }
  });

  it("coreSystem inheritance is still probabilistic and size-weighted, same as blend mode", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    let aWins = 0;
    const trials = 400;
    for (let seed = 0; seed < trials; seed++) {
      const offspring = produceOffspring(candidate, field, lecaC, {
        genetics: { rng: createRng(seed), inheritance: "discrete", mutationRate: 0 },
      });
      if (offspring.coreSystem === "A") aWins++;
    }
    const rate = aWins / trials;
    expect(rate).toBeGreaterThan(0.6);
    expect(rate).toBeLessThan(0.9);
  });

  it("coreSystem can flip to the other system when its own mutation event fires", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    const systems = new Set<string>();
    for (let seed = 0; seed < 100; seed++) {
      systems.add(produceOffspring(candidate, field, lecaC, {
        genetics: { rng: createRng(seed), inheritance: "discrete", mutationRate: 1 },
      }).coreSystem);
    }
    expect(systems).toEqual(new Set(["A", "B"]));
  });

  it("is deterministic for a given rng seed, same as blend mode", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    const a = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(7), inheritance: "discrete" } });
    const b = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(7), inheritance: "discrete" } });
    expect(a).toEqual(b);
  });

  it("omitting inheritance (or passing \"blend\") keeps the original blend behavior unchanged", () => {
    const { field, lecaC, candidate } = geneticsSetup();
    const implicitBlend = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(7) } });
    const explicitBlend = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(7), inheritance: "blend" } });
    expect(implicitBlend).toEqual(explicitBlend);
  });
});

describe("produceOffspring with genetics.compatibilityAlleleSpaceSize (allorecognition trait)", () => {
  function setupWithAlleles(alleleA: number, alleleB: number) {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.8 },
        { id: 2, centroidX: 20, centroidY: 10, size: 10, dominantChannel: "volatility" as const, stability: 0.4 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const, compatibilityAllele: alleleA },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const, compatibilityAllele: alleleB },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };
    return { field, lecaC, candidate };
  }

  it("not set at all: compatibilityAllele is completely absent from the offspring, same as before this option existed", () => {
    const { field, lecaC, candidate } = setupWithAlleles(3, 5);
    const offspring = produceOffspring(candidate, field, lecaC, {
      genetics: { rng: createRng(7), inheritance: "discrete", mutationRate: 0 },
    });
    expect(offspring.compatibilityAllele).toBeUndefined();
    expect(offspring.mutatedTraits).not.toContain("compatibilityAllele");
  });

  it("set, mutationRate 0: offspring's allele is wholly one parent's, never a blend of both", () => {
    const { field, lecaC, candidate } = setupWithAlleles(3, 5);
    const offspring = produceOffspring(candidate, field, lecaC, {
      genetics: { rng: createRng(7), inheritance: "discrete", mutationRate: 0, compatibilityAlleleSpaceSize: 100 },
    });
    expect([3, 5]).toContain(offspring.compatibilityAllele);
    expect(offspring.mutatedTraits).not.toContain("compatibilityAllele");
  });

  it("set, mutationRate 1: always mutates to a fresh value in range, and is recorded in mutatedTraits", () => {
    const { field, lecaC, candidate } = setupWithAlleles(3, 5);
    for (const seed of [1, 2, 3, 4, 5]) {
      const offspring = produceOffspring(candidate, field, lecaC, {
        genetics: { rng: createRng(seed), inheritance: "discrete", mutationRate: 1, compatibilityAlleleSpaceSize: 10 },
      });
      expect(offspring.mutatedTraits).toContain("compatibilityAllele");
      expect(offspring.compatibilityAllele).toBeGreaterThanOrEqual(0);
      expect(offspring.compatibilityAllele).toBeLessThan(10);
    }
  });

  it("is an independent mutation event from coreSystem/size/stability -- not entangled with them", () => {
    // mutationRate 1 forces every trait to mutate; confirm compatibilityAllele
    // mutating doesn't require or imply coreSystem also appearing mutated
    // via the same roll (they use separate rng.child labels).
    const { field, lecaC, candidate } = setupWithAlleles(3, 5);
    const offspring = produceOffspring(candidate, field, lecaC, {
      genetics: { rng: createRng(1), inheritance: "discrete", mutationRate: 1, compatibilityAlleleSpaceSize: 10 },
    });
    // All traits mutate at rate 1, so all four should appear -- this
    // just confirms the new trait coexists correctly with the existing
    // three rather than breaking their own tracking.
    expect(new Set(offspring.mutatedTraits)).toEqual(new Set(["size", "stability", "coreSystem", "compatibilityAllele"]));
  });

  it("missing allele data on either parent: compatibilityAllele is left undefined, not defaulted to 0 or guessed", () => {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.8 },
        { id: 2, centroidX: 20, centroidY: 10, size: 10, dominantChannel: "volatility" as const, stability: 0.4 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const, compatibilityAllele: 3 },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const }, // no allele at all
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };
    const offspring = produceOffspring(candidate, field, lecaC, {
      genetics: { rng: createRng(7), inheritance: "discrete", mutationRate: 0, compatibilityAlleleSpaceSize: 100 },
    });
    expect(offspring.compatibilityAllele).toBeUndefined();
  });
});

describe("produceOffspring with lightMetabolism", () => {
  function setupWithLight(lightA: number, lightB: number) {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.8 },
        { id: 2, centroidX: 20, centroidY: 10, size: 10, dominantChannel: "volatility" as const, stability: 0.4 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const, lightMetabolism: lightA },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const, lightMetabolism: lightB },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };
    return { field, lecaC, candidate };
  }

  it("missing on both parents: absent from the offspring, same as before this trait existed", () => {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.8 },
        { id: 2, centroidX: 20, centroidY: 10, size: 10, dominantChannel: "volatility" as const, stability: 0.4 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };
    const offspring = produceOffspring(candidate, field, lecaC, {});
    expect(offspring.lightMetabolism).toBeUndefined();
  });

  it("missing on only one parent: still left undefined, not defaulted to the other parent's value", () => {
    const field = {
      resolution: 100,
      globs: [
        { id: 1, centroidX: 10, centroidY: 10, size: 30, dominantChannel: "energy" as const, stability: 0.8 },
        { id: 2, centroidX: 20, centroidY: 10, size: 10, dominantChannel: "volatility" as const, stability: 0.4 },
      ],
    };
    const lecaC = [
      { globId: 1, coreSystem: "A" as const, shellSystem: "B" as const, lightMetabolism: 0.7 },
      { globId: 2, coreSystem: "B" as const, shellSystem: "A" as const },
    ];
    const candidate = { organismA: { memberGlobIds: [1] }, organismB: { memberGlobIds: [2] }, distance: 10 };
    const offspring = produceOffspring(candidate, field, lecaC, {});
    expect(offspring.lightMetabolism).toBeUndefined();
  });

  it("default mode (no genetics option): a plain unweighted mean, same convention as size/stability", () => {
    const { field, lecaC, candidate } = setupWithLight(0.2, 0.8);
    const offspring = produceOffspring(candidate, field, lecaC, {});
    expect(offspring.lightMetabolism).toBeCloseTo(0.5, 9);
  });

  it("with genetics (blend mode): a weighted blend plus a bounded jitter, clamped to [0,1], not a wholesale one-parent draw", () => {
    const { field, lecaC, candidate } = setupWithLight(0.2, 0.8);
    const offspring = produceOffspring(candidate, field, lecaC, {
      genetics: { rng: createRng(7), inheritance: "blend" },
    });
    expect(offspring.lightMetabolism).toBeGreaterThanOrEqual(0);
    expect(offspring.lightMetabolism).toBeLessThanOrEqual(1);
    // A genuine blend-plus-jitter result should not land exactly on
    // either parent's raw value (vanishingly unlikely by construction).
    expect(offspring.lightMetabolism).not.toBeCloseTo(0.2, 6);
    expect(offspring.lightMetabolism).not.toBeCloseTo(0.8, 6);
  });

  it("is ALSO blended (not wholesale-inherited) under discrete inheritance mode -- unlike compatibilityAllele, there's no particulate version of this trait", () => {
    const { field, lecaC, candidate } = setupWithLight(0.2, 0.8);
    const offspring = produceOffspring(candidate, field, lecaC, {
      genetics: { rng: createRng(7), inheritance: "discrete", mutationRate: 0 },
    });
    // Under discrete mode, size/stability/coreSystem all come wholly
    // from one parent when mutationRate is 0 -- lightMetabolism should
    // NOT follow that pattern; it should still show blend behavior.
    expect(offspring.lightMetabolism).not.toBeCloseTo(0.2, 6);
    expect(offspring.lightMetabolism).not.toBeCloseTo(0.8, 6);
  });

  it("is deterministic for a given rng seed", () => {
    const { field, lecaC, candidate } = setupWithLight(0.2, 0.8);
    const a = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(99), inheritance: "blend" } });
    const b = produceOffspring(candidate, field, lecaC, { genetics: { rng: createRng(99), inheritance: "blend" } });
    expect(a.lightMetabolism).toBe(b.lightMetabolism);
  });
});
