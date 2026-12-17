import { describe, expect, it, vi } from "vitest";
import * as rng from "../core/rng";
import { createSimulation, diagnostics, stepSimulation, type Simulation } from "./index";

describe("physical lab", () => {
  it("repeats seeded initial conditions and trajectories", () => {
    const a = createSimulation(42, 12);
    const b = createSimulation(42, 12);
    expect(createSimulation(43, 12).particles).not.toEqual(a.particles);
    for (let i = 0; i < 200; i++) {
      stepSimulation(a);
      stepSimulation(b);
    }
    expect(a).toEqual(b);
  });

  it("does not use randomness during stepping", () => {
    const simulation = createSimulation(1, 5);
    const random = vi.spyOn(Math, "random");
    const createRng = vi.spyOn(rng, "createRng");
    try {
      for (let i = 0; i < 20; i++) stepSimulation(simulation);
      expect(random).not.toHaveBeenCalled();
      expect(createRng).not.toHaveBeenCalled();
    } finally {
      random.mockRestore();
      createRng.mockRestore();
    }
  });

  it("conserves momentum and approximately preserves energy over many steps", () => {
    const simulation = createSimulation(123, 20);
    const initial = diagnostics(simulation);
    for (let i = 0; i < 3000; i++) stepSimulation(simulation);
    const final = diagnostics(simulation);
    expect(final.mass).toBeCloseTo(initial.mass, 12);
    for (const axis of ["x", "y", "z"] as const) {
      expect(final.momentum[axis]).toBeCloseTo(initial.momentum[axis], 11);
      for (const particle of simulation.particles) {
        expect(Number.isFinite(particle.position[axis])).toBe(true);
        expect(Number.isFinite(particle.velocity[axis])).toBe(true);
      }
    }
    expect(Math.abs(final.energyDrift)).toBeLessThan(0.01);
  });

  it("handles close and coincident particles without singularities", () => {
    const simulation: Simulation = {
      time: 0,
      initialEnergy: 0,
      particles: [
        { id: 0, mass: 1, position: { x: 0, y: 0, z: 0 }, velocity: { x: 0.1, y: 0, z: 0 } },
        { id: 1, mass: 2, position: { x: 0, y: 0, z: 0 }, velocity: { x: -0.05, y: 0, z: 0 } },
      ],
    };
    simulation.initialEnergy = diagnostics(simulation).energy;
    for (let i = 0; i < 2000; i++) stepSimulation(simulation);
    const result = diagnostics(simulation);
    expect(Number.isFinite(result.energy)).toBe(true);
    expect(Math.abs(result.energyDrift)).toBeLessThan(0.02);
    expect(result.momentum.x).toBeCloseTo(0, 12);
  });

  it("bounds the particle count", () => {
    expect(() => createSimulation(0, 0)).toThrow(RangeError);
    expect(() => createSimulation(0, 101)).toThrow(RangeError);
  });
});
