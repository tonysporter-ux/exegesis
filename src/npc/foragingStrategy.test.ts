import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import {
  chooseExploitationTarget,
  preyCatchProbability,
  simulateForagingAttempt,
  summarizeForagingObservations,
  type ForagingEnvironment,
  type ForagingObservation,
} from "./foragingStrategy";

describe("summarizeForagingObservations", () => {
  it("has no dominant belief for an empty observation list", () => {
    const belief = summarizeForagingObservations([], 0);
    expect(belief.dominant).toBeUndefined();
    expect(belief.count.plant).toBe(0);
    expect(belief.count.prey).toBe(0);
  });

  it("is dominant for a target with any observations even if the other has none", () => {
    const observations: ForagingObservation[] = [
      { target: "plant", outcome: { energyReward: 1, signalValue: 0 }, source: "personal" },
    ];
    const belief = summarizeForagingObservations(observations, 0);
    expect(belief.dominant).toBe("plant");
    expect(belief.estimate.plant).toBe(1);
    expect(belief.count.prey).toBe(0);
  });

  it("computes the incremental sample mean per target and per channel, personal and imitated weighted equally", () => {
    const observations: ForagingObservation[] = [
      { target: "prey", outcome: { energyReward: 2, signalValue: 0.5 }, source: "personal" },
      { target: "prey", outcome: { energyReward: 4, signalValue: 0.3 }, source: "imitated" },
      { target: "plant", outcome: { energyReward: 1, signalValue: 0 }, source: "personal" },
    ];
    const belief = summarizeForagingObservations(observations, 0);
    expect(belief.estimate.prey).toBeCloseTo(3, 10);
    expect(belief.signalEstimate.prey).toBeCloseTo(0.4, 10);
    expect(belief.count.prey).toBe(2);
    expect(belief.estimate.plant).toBeCloseTo(1, 10);
    expect(belief.dominant).toBe("prey");
  });

  it("picks the strictly higher energy-estimate target as dominant when statusWeight is 0", () => {
    const observations: ForagingObservation[] = [
      { target: "plant", outcome: { energyReward: 5, signalValue: 0 }, source: "personal" },
      { target: "prey", outcome: { energyReward: 1, signalValue: 0 }, source: "personal" },
    ];
    expect(summarizeForagingObservations(observations, 0).dominant).toBe("plant");
  });

  it("flips the dominant target once statusWeight weighs in a large enough signal estimate", () => {
    const observations: ForagingObservation[] = [
      { target: "plant", outcome: { energyReward: 5, signalValue: 0 }, source: "personal" },
      { target: "prey", outcome: { energyReward: 1, signalValue: 2 }, source: "personal" },
    ];
    expect(summarizeForagingObservations(observations, 0).dominant).toBe("plant");
    expect(summarizeForagingObservations(observations, 5).dominant).toBe("prey"); // 1 + 5*2 = 11 > 5
  });
});

describe("chooseExploitationTarget", () => {
  it("acts on the dominant target when epsilon is 0 and a belief exists", () => {
    const rng = createRng(1);
    const belief = summarizeForagingObservations(
      [{ target: "prey", outcome: { energyReward: 1, signalValue: 0 }, source: "personal" }],
      0,
    );
    for (let i = 0; i < 20; i++) {
      expect(chooseExploitationTarget(belief, { epsilon: 0 }, rng)).toBe("prey");
    }
  });

  it("explores both targets when there is no belief yet, even with epsilon 0", () => {
    const rng = createRng(1);
    const belief = summarizeForagingObservations([], 0);
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      seen.add(chooseExploitationTarget(belief, { epsilon: 0 }, rng));
    }
    expect(seen.has("plant")).toBe(true);
    expect(seen.has("prey")).toBe(true);
  });

  it("occasionally explores away from the dominant target when epsilon > 0", () => {
    const rng = createRng(7);
    const belief = summarizeForagingObservations(
      [{ target: "plant", outcome: { energyReward: 1, signalValue: 0 }, source: "personal" }],
      0,
    );
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      seen.add(chooseExploitationTarget(belief, { epsilon: 0.3 }, rng));
    }
    expect(seen.has("plant")).toBe(true);
    expect(seen.has("prey")).toBe(true);
  });
});

describe("preyCatchProbability", () => {
  it("stays within [0, 1] even when the raw Holling rate would exceed 1", () => {
    // This exact miscalculation (a raw rate used directly as a
    // probability) was caught in verification BEFORE being committed --
    // see this module's header. Checked here so it can't silently
    // regress.
    const environment: ForagingEnvironment = {
      plantDensity: 100,
      preyDensity: 60,
      plantHandlingTime: 0.3,
      preyHandlingTime: 0.6,
      plantEnergyPerUnit: 1,
      preyEnergyPerUnit: 2,
      preyPursuitCost: 1,
      attackRate: 1,
      attemptDuration: 1, // deliberately NOT scaled down -- raw rate here is > 1
      noiseFraction: 0.1,
    };
    expect(preyCatchProbability(environment)).toBeLessThanOrEqual(1);
    expect(preyCatchProbability(environment)).toBeGreaterThanOrEqual(0);
  });
});

describe("simulateForagingAttempt", () => {
  const environment: ForagingEnvironment = {
    plantDensity: 100,
    preyDensity: 60,
    plantHandlingTime: 0.3,
    preyHandlingTime: 0.6,
    plantEnergyPerUnit: 1,
    preyEnergyPerUnit: 2,
    preyPursuitCost: 1,
    attackRate: 1,
    attemptDuration: 0.25,
    noiseFraction: 0.1,
  };

  it("plant never yields a negative reward and never carries signal value", () => {
    const rng = createRng(3);
    for (let i = 0; i < 500; i++) {
      const outcome = simulateForagingAttempt("plant", environment, rng);
      expect(outcome.energyReward).toBeGreaterThanOrEqual(0);
      expect(outcome.signalValue).toBe(0);
    }
  });

  it("prey can yield a negative net reward (pursuit cost with no catch)", () => {
    const rng = createRng(3);
    let sawNegative = false;
    for (let i = 0; i < 500; i++) {
      const outcome = simulateForagingAttempt("prey", environment, rng);
      if (outcome.energyReward < 0) sawNegative = true;
    }
    expect(sawNegative).toBe(true);
  });

  it("prey only carries signal value on a successful catch, and the pursuit cost is paid either way", () => {
    const rng = createRng(5);
    for (let i = 0; i < 500; i++) {
      const outcome = simulateForagingAttempt("prey", environment, rng);
      if (outcome.signalValue > 0) {
        // a success: energyReward reflects a real catch minus the pursuit cost
        expect(outcome.energyReward).toBeGreaterThan(-environment.preyPursuitCost);
      } else {
        // a failure: exactly the pursuit cost, nothing else
        expect(outcome.energyReward).toBeCloseTo(-environment.preyPursuitCost, 10);
        expect(outcome.signalValue).toBe(0);
      }
    }
  });

  it("converges to the right mean energy reward per target over many samples", () => {
    const rng = createRng(4);
    let plantTotal = 0;
    let preyTotal = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      plantTotal += simulateForagingAttempt("plant", environment, rng).energyReward;
      preyTotal += simulateForagingAttempt("prey", environment, rng).energyReward;
    }
    const holling2 = (a: number, h: number, d: number) => (a * d) / (1 + a * h * d);
    const expectedPlant = holling2(1, 0.3, 100) * environment.attemptDuration * 1;
    const p = Math.min(1, holling2(1, 0.6, 60) * environment.attemptDuration);
    const expectedPrey = p * 2 - 1;
    expect(plantTotal / n).toBeCloseTo(expectedPlant, 1);
    expect(preyTotal / n).toBeCloseTo(expectedPrey, 1);
  });
});
