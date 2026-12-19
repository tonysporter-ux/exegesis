import { describe, expect, it } from "vitest";
import {
  createSurfaceSimulation,
  setSurfaceEnvironment,
  stepSurface,
  surfaceDiagnostics,
} from "./index";

describe("mesoscopic reactive surface field", () => {
  it("replays seeded initial conditions and trajectories exactly", () => {
    const a = createSurfaceSimulation(123, { resolution: 12 });
    const b = createSurfaceSimulation(123, { resolution: 12 });
    const otherSeed = createSurfaceSimulation(124, { resolution: 12 });
    expect(a.mobileA).toEqual(b.mobileA);
    expect(a.moisture).toEqual(b.moisture);
    expect(otherSeed.mobileA).not.toEqual(a.mobileA);
    for (let i = 0; i < 80; i++) {
      stepSurface(a);
      stepSurface(b);
    }
    expect(a.mobileA).toEqual(b.mobileA);
    expect(a.depositAB).toEqual(b.depositAB);
    expect(surfaceDiagnostics(a)).toEqual(surfaceDiagnostics(b));
  });

  it("conserves both component inventories during closed-boundary transport and reactions", () => {
    const simulation = createSurfaceSimulation(7, { resolution: 16 });
    for (let i = 0; i < 300; i++) stepSurface(simulation);
    const d = surfaceDiagnostics(simulation);
    expect(d.aBalanceErrorMol).toBeCloseTo(0, 10);
    expect(d.bBalanceErrorMol).toBeCloseTo(0, 10);
    expect(simulation.externalAInventoryMol).toBeCloseTo(0, 12);
    expect(simulation.externalBInventoryMol).toBeCloseTo(0, 12);
    expect(d.totalMassKg).toBeGreaterThan(0);
  });

  it("accounts for component exchange with fixed-concentration boundaries", () => {
    const simulation = createSurfaceSimulation(9, {
      resolution: 10,
      boundaryMode: "reservoir",
      boundaryAMolPerM2: 0,
      boundaryBMolPerM2: 0,
    });
    for (let i = 0; i < 30; i++) stepSurface(simulation);
    const d = surfaceDiagnostics(simulation);
    expect(simulation.externalAInventoryMol).toBeLessThan(0);
    expect(simulation.externalBInventoryMol).toBeLessThan(0);
    expect(d.aBalanceErrorMol).toBeCloseTo(0, 10);
    expect(d.bBalanceErrorMol).toBeCloseTo(0, 10);
  });

  it("changes topography through substrate dissolution and product deposition", () => {
    const dissolution = createSurfaceSimulation(2, {
      resolution: 8,
      dtSeconds: 0.25,
      substrateDissolutionPerS: 0.02,
      precipitationM2PerMolS: 0,
      depositDissolutionPerS: 0,
    });
    const initialDissolutionHeight = surfaceDiagnostics(dissolution).averageHeightM;
    for (let i = 0; i < 20; i++) stepSurface(dissolution);
    expect(surfaceDiagnostics(dissolution).averageHeightM).toBeLessThan(initialDissolutionHeight);

    const precipitation = createSurfaceSimulation(3, {
      resolution: 8,
      substrateDissolutionPerS: 0,
      precipitationM2PerMolS: 0.2,
      depositDissolutionPerS: 0,
    });
    const initialPrecipitationHeight = surfaceDiagnostics(precipitation).averageHeightM;
    for (let i = 0; i < 20; i++) stepSurface(precipitation);
    expect(surfaceDiagnostics(precipitation).averageHeightM).toBeGreaterThan(initialPrecipitationHeight);
    expect(surfaceDiagnostics(precipitation).averagePorosity).toBeGreaterThan(0);
  });

  it("uses explicit diffusion stability bounds and validates environmental fields", () => {
    expect(() => createSurfaceSimulation(1, { dtSeconds: 100 })).toThrow(RangeError);
    const simulation = createSurfaceSimulation(1, { resolution: 8 });
    expect(() => setSurfaceEnvironment(simulation, 0, 0, { moisture: 1.1 })).toThrow(RangeError);
    expect(() => setSurfaceEnvironment(simulation, 0, 0, { temperatureK: 401 })).toThrow(RangeError);
    setSurfaceEnvironment(simulation, 0, 0, { moisture: 0, temperatureK: 300 });
    expect(simulation.moisture[0]).toBe(0);
    expect(simulation.temperatureK[0]).toBe(300);
  });
});
