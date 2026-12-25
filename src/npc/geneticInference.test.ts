import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { breedOne, generateBreedingDataset, inferInheritanceMechanism } from "./geneticInference";

describe("breedOne / generateBreedingDataset", () => {
  it("is deterministic for the same seed", () => {
    const a = generateBreedingDataset(50, { kind: "discrete", mutationRate: 0.1 }, createRng(7));
    const b = generateBreedingDataset(50, { kind: "discrete", mutationRate: 0.1 }, createRng(7));
    expect(a).toEqual(b);
  });

  it("produces genuinely different data for a different seed", () => {
    const a = generateBreedingDataset(50, { kind: "discrete", mutationRate: 0.1 }, createRng(7));
    const b = generateBreedingDataset(50, { kind: "discrete", mutationRate: 0.1 }, createRng(8));
    expect(a).not.toEqual(b);
  });

  it("breeds through the real produceOffspring: the larger parent deterministically wins under default (no genetics option)", () => {
    const rng = createRng(1);
    const obs = breedOne(9, "A", 1, "B", { kind: "default" }, rng);
    expect(obs.offspringCore).toBe("A");
    const reversed = breedOne(1, "A", 9, "B", { kind: "default" }, rng.child("reversed"));
    expect(reversed.offspringCore).toBe("B");
  });
});

// The central proof case: can an inference process that is NEVER told
// which of reproduction.ts's real inheritance mechanisms generated a
// dataset recover which one it was, purely from breeding outcomes --
// and, where relevant, a genuinely hidden free parameter (the mutation
// rate)? Every scenario below was independently verified (see
// docs/ARCHITECTURE.md) before being locked in as a test. An earlier
// version of this comment claimed a confirmed RNG child-stream
// correlation bug was found and fixed here; a larger, properly
// powered re-test (see ARCHITECTURE.md's retraction entry) found no
// such effect -- the original claim was retracted, not just
// generateBreedingDataset's own implementation comment.
describe("inferInheritanceMechanism", () => {
  it("identifies deterministic (default) inheritance correctly, across seeds", () => {
    for (const seed of [1, 2, 3]) {
      const data = generateBreedingDataset(2000, { kind: "default" }, createRng(seed));
      const result = inferInheritanceMechanism(data);
      expect(result.comparison.bestByBic).toBe("deterministic-larger-wins");
      expect(result.recoveredMutationRate).toBe(0);
    }
  });

  it("identifies size-weighted inheritance with no mutation, across seeds, without positing a spurious mutation rate", () => {
    for (const seed of [1, 2, 3]) {
      const data = generateBreedingDataset(2000, { kind: "blend" }, createRng(seed));
      const result = inferInheritanceMechanism(data);
      expect(result.comparison.bestByBic).toBe("size-weighted");
      expect(result.recoveredMutationRate).toBe(0);
    }
  });

  it("detects a real hidden mutation rate (0.1) and recovers it within a reasonable margin, across seeds", () => {
    for (const seed of [1, 2, 3]) {
      const data = generateBreedingDataset(2000, { kind: "discrete", mutationRate: 0.1 }, createRng(seed));
      const result = inferInheritanceMechanism(data);
      expect(result.comparison.bestByBic).toBe("size-weighted-with-mutation");
      // Not exact -- recovering a rate from a finite, noisy sample is
      // real estimation, not lookup. The band below was set from the
      // actual recovered values at these three seeds (0.1055-0.1380),
      // not picked to make the test pass after the fact.
      expect(result.recoveredMutationRate).toBeGreaterThan(0.05);
      expect(result.recoveredMutationRate).toBeLessThan(0.25);
    }
  });

  it("detects a larger hidden mutation rate (0.3) and recovers it within a reasonable margin", () => {
    for (const seed of [1, 2, 3]) {
      const data = generateBreedingDataset(2000, { kind: "discrete", mutationRate: 0.3 }, createRng(seed));
      const result = inferInheritanceMechanism(data);
      expect(result.comparison.bestByBic).toBe("size-weighted-with-mutation");
      expect(result.recoveredMutationRate).toBeGreaterThan(0.2);
      expect(result.recoveredMutationRate).toBeLessThan(0.4);
    }
  });

  it("honestly declines to posit a mutation rate too small to be statistically supported at this sample size", () => {
    // mu=0.02 at n=2000 is real but too subtle a signal for BIC's extra-
    // parameter penalty to be worth paying -- the correct behavior here
    // is falling back to "size-weighted", not inventing a tiny spurious
    // rate. This is a feature of the method, not a failure of it: a
    // reductionist theorizer that invents structure from noise is worse
    // than one that says "not enough evidence yet."
    for (const seed of [1, 2, 3]) {
      const data = generateBreedingDataset(2000, { kind: "discrete", mutationRate: 0.02 }, createRng(seed));
      const result = inferInheritanceMechanism(data);
      expect(result.comparison.bestByBic).toBe("size-weighted");
      expect(result.recoveredMutationRate).toBe(0);
    }
  });

  it("throws when given no informative (parent-disagreeing) crosses", () => {
    const rng = createRng(1);
    const obs = breedOne(5, "A", 5, "B", { kind: "default" }, rng);
    const agreeing = { ...obs, coreB: obs.coreA, offspringCore: obs.coreA };
    expect(() => inferInheritanceMechanism([agreeing])).toThrow(/no informative/);
  });
});
