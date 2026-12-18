import { describe, expect, it } from "vitest";
import { presetInput, runCollision } from "./index";

describe("bounded collision experiment", () => {
  it("retains ambient carbon and nitrogen without asserting a reaction rate", () => {
    const result = runCollision(presetInput("ambient"));
    expect(result.final.carbon.phase).toBe("solid (graphite)");
    expect(result.final.nitrogen.phase).toBe("gas");
    expect(result.final.carbon.temperatureK).toBe(298.15);
    expect(result.final.nitrogen.temperatureK).toBe(298.15);
    expect(result.chemistry.status).toBe("unresolved chemistry/no supported reaction");
    expect(result.chemistry.rate).toBeNull();
  });

  it("conserves mass, elemental inventories, momentum and the energy ledger", () => {
    for (const preset of ["ambient", "energetic", "cryogenic"] as const) {
      const result = runCollision(presetInput(preset));
      expect(result.final.totalMassKg).toBe(2);
      expect(result.final.speciesMoles).toEqual(result.initial.speciesMoles);
      expect(result.final.elementalMoles).toEqual(result.initial.elementalMoles);
      expect(result.final.elementalMoles.C).toBeCloseTo(1 / 0.012011, 10);
      expect(result.final.elementalMoles.N).toBeCloseTo(2 / 0.0280134, 10);
      expect(result.ledger.momentumAfterKgMPerS).toEqual(result.ledger.momentumBeforeKgMPerS);
      expect(result.ledger.accountedJ).toBeCloseTo(result.ledger.initialLabKineticJ, 8);
      if (result.ledger.boundaryWorkJ !== null && result.ledger.internalEnergyIncreaseJ !== null) {
        expect(result.ledger.internalEnergyIncreaseJ + result.ledger.boundaryWorkJ)
          .toBeCloseTo(result.ledger.heatEnthalpyJ, 8);
      } else {
        expect(result.ledger.unresolvedHeatReservoirJ).toBe(result.ledger.heatEnthalpyJ);
      }
    }
  });

  it("handles nitrogen boiling with latent heat without changing its atoms", () => {
    const result = runCollision(presetInput("cryogenic"));
    expect(result.final.nitrogen.phase).toBe("liquid + gas");
    expect(result.final.nitrogen.temperatureK).toBe(77.36);
    expect((result.final.nitrogen.liquidKg ?? 0) + (result.final.nitrogen.gasKg ?? 0)).toBeCloseTo(1);
    expect(result.chemistry.rate).toBeNull();
  });

  it("marks energetic shock and phases unresolved rather than inventing products", () => {
    const result = runCollision(presetInput("energetic"));
    expect(result.contact.shock).toContain("Unsupported");
    expect(result.final.carbon.phase).toBe("unresolved");
    expect(result.final.nitrogen.phase).toBe("unresolved");
    expect(result.chemistry.rate).toBeNull();
  });

  it("replays deterministically and rejects unbounded inputs", () => {
    const input = { ...presetInput("cryogenic"), angle: 45 };
    expect(runCollision(input)).toEqual(runCollision(input));
    for (const invalid of [{ ...input, velocity: Infinity }, { ...input, angle: -1 }, { ...input, contactArea: 0 }]) {
      expect(() => runCollision(invalid)).toThrow(RangeError);
    }
  });

  it("reports momentum in normal and tangential coordinates", () => {
    const result = runCollision({ ...presetInput("ambient"), velocity: 100, angle: 90 });
    expect(result.ledger.momentumBeforeKgMPerS[0]).toBeCloseTo(0, 10);
    expect(result.ledger.momentumBeforeKgMPerS[1]).toBeCloseTo(100, 10);
    expect(result.ledger.momentumAfterKgMPerS).toEqual(result.ledger.momentumBeforeKgMPerS);
  });
});
