import { describe, expect, it, vi } from "vitest";
import { createSimulation, diagnostics, SOFTENING, stepSimulation, type Simulation } from "./index";
import * as rng from "../core/rng";

describe("gravitational well", () => {
  it("uses the same seeded initial conditions for both modes", () => {
    expect(createSimulation(42, "gravity").bodies).toEqual(createSimulation(42, "contact").bodies);
    expect(createSimulation(42, "gravity").bodies).toEqual(createSimulation(42, "gravity").bodies);
    expect(createSimulation(43, "gravity").bodies).not.toEqual(createSimulation(42, "gravity").bodies);
  });

  it("keeps a two-body circular orbit stable without an inward spiral", () => {
    const sim = createSimulation(1, "gravity", 1);
    const star = sim.bodies[0]!;
    const particle = sim.bodies[1]!;
    const r = 3;
    const speed = Math.sqrt((star.mass + particle.mass) * r * r / (r * r + SOFTENING ** 2) ** 1.5);
    star.position = { x: 0, y: 0 };
    star.velocity = { x: 0, y: -speed * particle.mass / (star.mass + particle.mass) };
    particle.position = { x: r, y: 0 };
    particle.velocity = { x: 0, y: speed * star.mass / (star.mass + particle.mass) };
    sim.initialEnergy = diagnostics(sim).energy;
    const initial = diagnostics(sim);
    let minRadius = r;
    let maxRadius = r;
    for (let i = 0; i < 20000; i++) {
      stepSimulation(sim);
      const radius = Math.hypot(particle.position.x - star.position.x, particle.position.y - star.position.y);
      minRadius = Math.min(minRadius, radius);
      maxRadius = Math.max(maxRadius, radius);
    }
    const final = diagnostics(sim);
    expect(maxRadius - minRadius).toBeLessThan(0.001);
    expect(Math.abs(final.energyDrift)).toBeLessThan(1e-7);
    expect(final.angularMomentum).toBeCloseTo(initial.angularMomentum, 11);
    expect(final.momentum.x).toBeCloseTo(initial.momentum.x, 11);
    expect(final.momentum.y).toBeCloseTo(initial.momentum.y, 11);
  });

  it.each(["gravity", "contact"] as const)("conserves momentum, angular momentum and energy in %s mode", (mode) => {
    const sim = createSimulation(9, mode, 20);
    const initial = diagnostics(sim);
    for (let i = 0; i < 3000; i++) stepSimulation(sim);
    const final = diagnostics(sim);
    expect(final.finite).toBe(true);
    expect(final.momentum.x).toBeCloseTo(initial.momentum.x, 10);
    expect(final.momentum.y).toBeCloseTo(initial.momentum.y, 10);
    expect(final.angularMomentum).toBeCloseTo(initial.angularMomentum, 10);
    expect(Math.abs(final.energyDrift)).toBeLessThan(0.001);
  });

  it("uses no randomness in stepping and produces repeatable trajectories", () => {
    const a = createSimulation(123, "contact", 10);
    const b = createSimulation(123, "contact", 10);
    const spy = vi.spyOn(rng, "createRng");
    const random = vi.spyOn(Math, "random");
    for (let i = 0; i < 100; i++) {
      stepSimulation(a);
      stepSimulation(b);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(random).not.toHaveBeenCalled();
    expect(a).toEqual(b);
    spy.mockRestore();
    random.mockRestore();
  });

  it("applies contact forces only in contact mode", () => {
    const a = createSimulation(5, "gravity", 2);
    const b: Simulation = structuredClone(a);
    b.mode = "contact";
    for (const sim of [a, b]) {
      sim.bodies[1]!.position = { x: 3, y: 0 };
      sim.bodies[2]!.position = { x: 3.08, y: 0 };
      sim.bodies[1]!.velocity = { x: 0, y: 0 };
      sim.bodies[2]!.velocity = { x: 0, y: 0 };
      sim.initialEnergy = diagnostics(sim).energy;
    }
    stepSimulation(a);
    stepSimulation(b);
    expect(b.bodies[1]!.velocity.x).toBeLessThan(a.bodies[1]!.velocity.x);
    expect(Math.abs(diagnostics(b).energyDrift)).toBeLessThan(0.001);
  });
});
