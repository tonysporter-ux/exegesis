import { describe, expect, it } from "vitest";
import {
  createAccretionSimulation,
  stepAccretionSimulation,
  MIN_ACCRETION_PARTICLES,
  MAX_ACCRETION_PARTICLES,
  DEFAULT_ACCRETION_MERGE_STEPS,
  GAS_GIANT_PARTICLE_MULTIPLE,
  TOTAL_PARTICLE_MASS,
  gasGiantMassThreshold,
  singleParticleMass,
  isGasGiant,
} from "./accretion";

describe("createAccretionSimulation", () => {
  it("creates a star plus the requested number of particles", () => {
    const sim = createAccretionSimulation(11, 20);
    expect(sim.bodies.length).toBe(21);
    expect(sim.bodies[0]!.id).toBe(0);
  });

  it("the star starts stationary at the origin", () => {
    const sim = createAccretionSimulation(11, 20);
    expect(sim.bodies[0]).toMatchObject({ x: 0, y: 0, vx: 0, vy: 0 });
  });

  it("gives distinct particles distinct chemistry", () => {
    const sim = createAccretionSimulation(11, 10);
    expect(sim.bodies[1]!.chemistry.channels.density).not.toEqual(sim.bodies[2]!.chemistry.channels.density);
  });

  it("is deterministic for the same seed and particle count", () => {
    const a = createAccretionSimulation(42, 15);
    const b = createAccretionSimulation(42, 15);
    expect(a.bodies.map((bd) => ({ id: bd.id, mass: bd.mass, x: bd.x, y: bd.y }))).toEqual(
      b.bodies.map((bd) => ({ id: bd.id, mass: bd.mass, x: bd.x, y: bd.y })),
    );
    expect(a.bodies[1]!.chemistry.channels.density).toEqual(b.bodies[1]!.chemistry.channels.density);
  });

  it("rejects an out-of-range particle count", () => {
    expect(() => createAccretionSimulation(1, MIN_ACCRETION_PARTICLES - 1)).toThrow(RangeError);
    expect(() => createAccretionSimulation(1, MAX_ACCRETION_PARTICLES + 1)).toThrow(RangeError);
  });

  it("every body starts as its own single-point shape", () => {
    const sim = createAccretionSimulation(11, 10);
    for (const body of sim.bodies) {
      expect(body.shape).toEqual([{ dx: 0, dy: 0, radius: body.radius }]);
    }
  });
});

describe("stepAccretionSimulation", () => {
  it("keeps the star pinned at the origin after stepping, even under real gravity from nearby bodies", () => {
    const sim = createAccretionSimulation(11, 15);
    for (let i = 0; i < 25; i++) stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    expect(sim.bodies[0]).toMatchObject({ id: 0, x: 0, y: 0, vx: 0, vy: 0 });
  });

  it("advances the tick counter", () => {
    const sim = createAccretionSimulation(11, 10);
    stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    expect(sim.tick).toBe(1);
  });

  it("is deterministic for the same starting simulation", () => {
    const simA = createAccretionSimulation(11, 20);
    const simB = createAccretionSimulation(11, 20);
    for (let i = 0; i < 40; i++) {
      stepAccretionSimulation(simA, { chemistryMergeSteps: 50 });
      stepAccretionSimulation(simB, { chemistryMergeSteps: 50 });
    }
    expect(simA.bodies.map((b) => ({ id: b.id, mass: b.mass, x: b.x, y: b.y }))).toEqual(
      simB.bodies.map((b) => ({ id: b.id, mass: b.mass, x: b.x, y: b.y })),
    );
    expect(simA.mergeLog).toEqual(simB.mergeLog);
  });

  it("merges two bodies forced into contact: mass, radius, and shape all combine correctly", () => {
    const sim = createAccretionSimulation(11, MIN_ACCRETION_PARTICLES);
    const [p1, p2, ...rest] = sim.bodies.slice(1) as (typeof sim.bodies)[number][];
    // Far from the star (and from every other untouched particle) so
    // only these two collide with each other.
    sim.bodies = [
      sim.bodies[0]!,
      { ...p1!, x: 1000, y: 0, vx: 0, vy: 0 },
      { ...p2!, x: 1000.001, y: 0, vx: 0, vy: 0 },
      ...rest.map((p, i) => ({ ...p, x: 2000 + i * 10, y: 0, vx: 0, vy: 0 })),
    ];
    stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    const merged = sim.bodies.find((b) => Math.abs(b.x - 1000) < 1)!;
    expect(merged.mass).toBeCloseTo(p1!.mass + p2!.mass, 9);
    expect(merged.radius).toBeCloseTo(Math.cbrt(p1!.radius ** 3 + p2!.radius ** 3), 9);
    expect(merged.shape.length).toBe(2);
    expect(sim.mergeLog.length).toBe(1);
    expect(sim.mergeLog[0]!.combinedParticleCount).toBe(2);
  });

  it("a three-way chain merge accumulates all three shape points", () => {
    const sim = createAccretionSimulation(11, MIN_ACCRETION_PARTICLES);
    const [p1, p2, p3, ...rest] = sim.bodies.slice(1) as (typeof sim.bodies)[number][];
    sim.bodies = [
      sim.bodies[0]!,
      { ...p1!, x: 1000, y: 0, vx: 0, vy: 0 },
      { ...p2!, x: 1000.001, y: 0, vx: 0, vy: 0 },
      { ...p3!, x: 1000.002, y: 0, vx: 0, vy: 0 },
      ...rest.map((p, i) => ({ ...p, x: 2000 + i * 10, y: 0, vx: 0, vy: 0 })),
    ];
    stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    const merged = sim.bodies.find((b) => Math.abs(b.x - 1000) < 1)!;
    expect(merged.shape.length).toBe(3);
    expect(merged.mass).toBeCloseTo(p1!.mass + p2!.mass + p3!.mass, 9);
  });

  it("produces finite state for every body after many ticks", () => {
    const sim = createAccretionSimulation(23, 25);
    for (let i = 0; i < 60; i++) stepAccretionSimulation(sim, { chemistryMergeSteps: DEFAULT_ACCRETION_MERGE_STEPS });
    for (const body of sim.bodies) {
      expect(Number.isFinite(body.x)).toBe(true);
      expect(Number.isFinite(body.y)).toBe(true);
      expect(Number.isFinite(body.mass)).toBe(true);
      expect(Number.isFinite(body.radius)).toBe(true);
      for (const arr of Object.values(body.chemistry.channels)) {
        for (const v of arr) expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it("conserves total mass through merges (star + all bodies)", () => {
    const sim = createAccretionSimulation(23, 25);
    const totalBefore = sim.bodies.reduce((sum, b) => sum + b.mass, 0);
    for (let i = 0; i < 80; i++) stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    const totalAfter = sim.bodies.reduce((sum, b) => sum + b.mass, 0);
    expect(totalAfter).toBeCloseTo(totalBefore, 6);
  });

  it("gives a body a real atmosphere the same tick it merges past the gas-giant mass threshold, and none before", () => {
    const particleCount = 20;
    const sim = createAccretionSimulation(11, particleCount);
    const [p1, p2, p3, p4, p5, ...rest] = sim.bodies.slice(1) as (typeof sim.bodies)[number][];
    // GAS_GIANT_PARTICLE_MULTIPLE=5 single-particle masses -- force
    // exactly that many starting particles into one chain merge so the
    // combined body lands right at the threshold.
    expect(isGasGiant(p1!, particleCount)).toBe(false);
    expect(p1!.atmosphere).toBeUndefined();
    sim.bodies = [
      sim.bodies[0]!,
      { ...p1!, x: 1000, y: 0, vx: 0, vy: 0 },
      { ...p2!, x: 1000.001, y: 0, vx: 0, vy: 0 },
      { ...p3!, x: 1000.002, y: 0, vx: 0, vy: 0 },
      { ...p4!, x: 1000.003, y: 0, vx: 0, vy: 0 },
      { ...p5!, x: 1000.004, y: 0, vx: 0, vy: 0 },
      ...rest.map((p, i) => ({ ...p, x: 2000 + i * 10, y: 0, vx: 0, vy: 0 })),
    ];
    stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    const merged = sim.bodies.find((b) => Math.abs(b.x - 1000) < 1)!;
    expect(merged.shape.length).toBe(5);
    expect(merged.mass).toBeCloseTo(gasGiantMassThreshold(particleCount), 9);
    expect(isGasGiant(merged, particleCount)).toBe(true);
    expect(merged.atmosphere).toBeDefined();
    expect(merged.atmosphere!.field.u.length).toBeGreaterThan(0);

    // Every other (non-merged, below-threshold) body stays without one.
    for (const body of sim.bodies) {
      if (body.id !== 0 && body.id !== merged.id) {
        expect(isGasGiant(body, particleCount)).toBe(false);
        expect(body.atmosphere).toBeUndefined();
      }
    }
  });

  it("the star is never classified as a gas giant, regardless of mass", () => {
    const sim = createAccretionSimulation(11, 10);
    expect(isGasGiant(sim.bodies[0]!, 10)).toBe(false);
  });

  it("the gas-giant threshold scales with particle count, so it means the same real thing (several real mergers) at any particle count", () => {
    expect(gasGiantMassThreshold(10)).toBeCloseTo(GAS_GIANT_PARTICLE_MULTIPLE * singleParticleMass(10), 10);
    expect(gasGiantMassThreshold(150)).toBeCloseTo(GAS_GIANT_PARTICLE_MULTIPLE * singleParticleMass(150), 10);
    expect(gasGiantMassThreshold(150)).toBeLessThan(gasGiantMassThreshold(10));
    expect(singleParticleMass(10) * 10).toBeCloseTo(TOTAL_PARTICLE_MASS, 10);
  });

  it("an existing atmosphere keeps advancing (its own tick counter increases) on later simulation ticks", () => {
    const particleCount = 20;
    const sim = createAccretionSimulation(11, particleCount);
    const [p1, p2, p3, p4, p5, ...rest] = sim.bodies.slice(1) as (typeof sim.bodies)[number][];
    sim.bodies = [
      sim.bodies[0]!,
      { ...p1!, x: 1000, y: 0, vx: 0, vy: 0 },
      { ...p2!, x: 1000.001, y: 0, vx: 0, vy: 0 },
      { ...p3!, x: 1000.002, y: 0, vx: 0, vy: 0 },
      { ...p4!, x: 1000.003, y: 0, vx: 0, vy: 0 },
      { ...p5!, x: 1000.004, y: 0, vx: 0, vy: 0 },
      ...rest.map((p, i) => ({ ...p, x: 2000 + i * 10, y: 0, vx: 0, vy: 0 })),
    ];
    stepAccretionSimulation(sim, { chemistryMergeSteps: 50 }); // forms the gas giant, atmosphere tick 0
    const afterMerge = sim.bodies.find((b) => Math.abs(b.x - 1000) < 1)!;
    expect(afterMerge.atmosphere!.tick).toBe(0);
    for (let i = 0; i < 5; i++) stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    const later = sim.bodies.find((b) => b.id === afterMerge.id)!;
    expect(later.atmosphere!.tick).toBe(5);
  });
});
