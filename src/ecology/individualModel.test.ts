import { describe, expect, it } from "vitest";
import { createEcosystem, stepEcosystem, resetIdCounterForTests, type EcosystemParams } from "./individualModel";
import { createRng } from "../core/rng";

const ODE_PARAMS = {
  r: 1.0,
  K: 1500,
  a1: 0.001,
  h1: 0.1,
  e1: 0.5,
  m1: 0.1,
  a2: 0.00051, // solved so the ODE's predator equilibrium is H*=400 (see odeTarget docs/ARCHITECTURE.md entry)
  h2: 0.1,
  e2: 0.5,
  m2: 0.1,
};

function baseParams(mutationStdDevFraction: number): EcosystemParams {
  return {
    ...ODE_PARAMS,
    herbivoreReproThreshold: 2.0,
    predatorReproThreshold: 2.0,
    offspringEnergyShare: 0.5, // threshold * share = 1, the derived mass-action correspondence
    mutationStdDevFraction,
  };
}

function freshEcosystem(seed: number, initialTraitStdDevFraction: number) {
  resetIdCounterForTests();
  return createEcosystem({
    seed,
    initialResource: 950,
    initialHerbivoreCount: 400,
    initialPredatorCount: 669,
    baseHerbivoreAttackRate: ODE_PARAMS.a1,
    basePredatorAttackRate: ODE_PARAMS.a2,
    initialTraitStdDevFraction,
  });
}

describe("createEcosystem / stepEcosystem", () => {
  it("is deterministic for the same seed and rng state", () => {
    const paramsA = baseParams(0.05);
    const a0 = freshEcosystem(1, 0.1);
    const b0 = freshEcosystem(1, 0.1);
    let a = a0;
    let b = b0;
    const rngA = createRng(99);
    const rngB = createRng(99);
    for (let i = 0; i < 50; i++) {
      a = stepEcosystem(a, paramsA, 0.05, rngA);
      b = stepEcosystem(b, paramsA, 0.05, rngB);
    }
    expect(a.resource).toBe(b.resource);
    expect(a.herbivores.length).toBe(b.herbivores.length);
    expect(a.predators.length).toBe(b.predators.length);
  });

  it("never produces a negative resource or population count", () => {
    const params = baseParams(0.05);
    let state = freshEcosystem(2, 0.1);
    const rng = createRng(5);
    for (let i = 0; i < 2000; i++) {
      state = stepEcosystem(state, params, 0.05, rng);
      expect(state.resource).toBeGreaterThanOrEqual(0);
      expect(state.herbivores.length).toBeGreaterThanOrEqual(0);
      expect(state.predators.length).toBeGreaterThanOrEqual(0);
    }
  });

  // The control that isolates what actually drives this lab's central
  // finding (see docs/ARCHITECTURE.md): with heritable variance turned
  // OFF (every individual a clone of the base rate), the mass-action
  // calibration against the Rosenzweig-MacArthur ODE holds up --
  // the population stays bounded, near the ODE's predicted order of
  // magnitude (H*=400, P*=669), for a run long enough that an
  // uncalibrated model would already have diverged or collapsed.
  it("without heritable variance, stays bounded near the ODE-predicted scale (does not collapse)", () => {
    const params = baseParams(0); // no mutation
    let state = freshEcosystem(3, 0); // no initial trait variance either
    const rng = createRng(11);
    const herbivoreCounts: number[] = [];
    const predatorCounts: number[] = [];
    for (let i = 0; i < 6000; i++) {
      state = stepEcosystem(state, params, 0.05, rng);
      if (i >= 4000) {
        herbivoreCounts.push(state.herbivores.length);
        predatorCounts.push(state.predators.length);
      }
    }
    // Neither population collapsed, and both stayed within the same
    // order of magnitude as the ODE's equilibrium (400, 669) -- not an
    // exact match (see ARCHITECTURE.md on the residual offset), but
    // clearly not extinction and not an unbounded blowup either.
    expect(Math.min(...herbivoreCounts)).toBeGreaterThan(50);
    expect(Math.min(...predatorCounts)).toBeGreaterThan(50);
    expect(Math.max(...herbivoreCounts)).toBeLessThan(2000);
    expect(Math.max(...predatorCounts)).toBeLessThan(2000);
  });

  // The central, honest finding: turning heritable variance back ON
  // produces genuine selection -- higher-foraging-rate herbivores
  // out-reproduce others, and the population's mean attack rate rises
  // substantially over the run (measured directly, not assumed). This
  // is why the full model diverges from the static-parameter ODE: real
  // evolution, not a calibration bug.
  it("with heritable variance, herbivore mean attack rate evolves measurably upward through selection", () => {
    const params = baseParams(0.05);
    let state = freshEcosystem(1, 0.1);
    const rng = createRng(77);
    for (let i = 0; i < 4000; i++) {
      state = stepEcosystem(state, params, 0.05, rng);
    }
    const survivors = state.herbivores;
    expect(survivors.length).toBeGreaterThan(0);
    const meanAttackRate = survivors.reduce((sum, h) => sum + h.attackRate, 0) / survivors.length;
    // Base rate is 0.001; a real, substantial rise (not noise) is the claim.
    expect(meanAttackRate).toBeGreaterThan(ODE_PARAMS.a1 * 3);
  });
});
