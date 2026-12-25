import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import {
  chooseExploitationTarget,
  simulateForagingAttempt,
  summarizeForagingObservations,
  type ForagingEnvironment,
  type ForagingObservation,
} from "./foragingStrategy";

describe("summarizeForagingObservations", () => {
  it("has no dominant belief for an empty observation list", () => {
    const belief = summarizeForagingObservations([]);
    expect(belief.dominant).toBeUndefined();
    expect(belief.count.plant).toBe(0);
    expect(belief.count.prey).toBe(0);
  });

  it("is dominant for a target with any observations even if the other has none", () => {
    const observations: ForagingObservation[] = [{ target: "plant", reward: 1, source: "personal" }];
    const belief = summarizeForagingObservations(observations);
    expect(belief.dominant).toBe("plant");
    expect(belief.estimate.plant).toBe(1);
    expect(belief.count.prey).toBe(0);
  });

  it("computes the incremental sample mean per target, personal and imitated weighted equally", () => {
    const observations: ForagingObservation[] = [
      { target: "prey", reward: 2, source: "personal" },
      { target: "prey", reward: 4, source: "imitated" },
      { target: "plant", reward: 1, source: "personal" },
    ];
    const belief = summarizeForagingObservations(observations);
    expect(belief.estimate.prey).toBeCloseTo(3, 10);
    expect(belief.count.prey).toBe(2);
    expect(belief.estimate.plant).toBeCloseTo(1, 10);
    expect(belief.dominant).toBe("prey");
  });

  it("picks the strictly higher-estimate target as dominant", () => {
    const observations: ForagingObservation[] = [
      { target: "plant", reward: 5, source: "personal" },
      { target: "prey", reward: 1, source: "personal" },
    ];
    expect(summarizeForagingObservations(observations).dominant).toBe("plant");
  });
});

describe("chooseExploitationTarget", () => {
  it("acts on the dominant target when epsilon is 0 and a belief exists", () => {
    const rng = createRng(1);
    const belief = summarizeForagingObservations([{ target: "prey", reward: 1, source: "personal" }]);
    for (let i = 0; i < 20; i++) {
      expect(chooseExploitationTarget(belief, { epsilon: 0 }, rng)).toBe("prey");
    }
  });

  it("explores both targets when there is no belief yet, even with epsilon 0", () => {
    const rng = createRng(1);
    const belief = summarizeForagingObservations([]);
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      seen.add(chooseExploitationTarget(belief, { epsilon: 0 }, rng));
    }
    expect(seen.has("plant")).toBe(true);
    expect(seen.has("prey")).toBe(true);
  });

  it("occasionally explores away from the dominant target when epsilon > 0", () => {
    const rng = createRng(7);
    const belief = summarizeForagingObservations([{ target: "plant", reward: 1, source: "personal" }]);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      seen.add(chooseExploitationTarget(belief, { epsilon: 0.3 }, rng));
    }
    expect(seen.has("plant")).toBe(true);
    expect(seen.has("prey")).toBe(true);
  });
});

describe("simulateForagingAttempt", () => {
  const environment: ForagingEnvironment = {
    plantDensity: 100,
    preyDensity: 50,
    plantHandlingTime: 0.2,
    preyHandlingTime: 0.5,
    plantEnergyPerUnit: 1,
    preyEnergyPerUnit: 3,
    attackRate: 1,
    noiseFraction: 0.1,
  };

  it("never returns a negative reward", () => {
    const rng = createRng(3);
    for (let i = 0; i < 500; i++) {
      expect(simulateForagingAttempt("plant", environment, rng)).toBeGreaterThanOrEqual(0);
      expect(simulateForagingAttempt("prey", environment, rng)).toBeGreaterThanOrEqual(0);
    }
  });

  it("converges to the right mean yield per target over many samples", () => {
    const rng = createRng(4);
    let plantTotal = 0;
    let preyTotal = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      plantTotal += simulateForagingAttempt("plant", environment, rng);
      preyTotal += simulateForagingAttempt("prey", environment, rng);
    }
    const holling2 = (a: number, h: number, d: number) => (a * d) / (1 + a * h * d);
    const expectedPlant = holling2(1, 0.2, 100) * 1;
    const expectedPrey = holling2(1, 0.5, 50) * 3;
    expect(plantTotal / n).toBeCloseTo(expectedPlant, 1);
    expect(preyTotal / n).toBeCloseTo(expectedPrey, 1);
  });
});
