import { describe, expect, it } from "vitest";
import {
  createChemistrySimulation,
  stepChemistrySimulation,
  MIN_PLANETS,
  MAX_PLANETS,
  DEFAULT_CHEMISTRY_MERGE_STEPS,
} from "./index";

describe("createChemistrySimulation", () => {
  it("creates the requested number of planets plus a star", () => {
    const sim = createChemistrySimulation(11, 4);
    expect(sim.bodies.length).toBe(4);
    expect(sim.star.id).toBe(0);
  });

  it("gives distinct planets distinct chemistry (not copies of each other)", () => {
    const sim = createChemistrySimulation(11, 3);
    const [a, b] = sim.bodies;
    expect(a!.chemistry.channels.density).not.toEqual(b!.chemistry.channels.density);
  });

  it("is deterministic for the same seed and planet count", () => {
    const sim1 = createChemistrySimulation(42, 3);
    const sim2 = createChemistrySimulation(42, 3);
    expect(sim1.bodies.map((b) => ({ ...b, chemistry: { ...b.chemistry, channels: undefined } }))).toEqual(
      sim2.bodies.map((b) => ({ ...b, chemistry: { ...b.chemistry, channels: undefined } })),
    );
    expect(sim1.bodies[0]!.chemistry.channels.density).toEqual(sim2.bodies[0]!.chemistry.channels.density);
  });

  it("rejects an out-of-range planet count", () => {
    expect(() => createChemistrySimulation(1, MIN_PLANETS - 1)).toThrow(RangeError);
    expect(() => createChemistrySimulation(1, MAX_PLANETS + 1)).toThrow(RangeError);
  });

  it("places planets at increasing orbital distances from the star", () => {
    const sim = createChemistrySimulation(7, 4);
    const distances = sim.bodies.map((b) => Math.hypot(b.x - sim.star.x, b.y - sim.star.y));
    for (let i = 1; i < distances.length; i++) expect(distances[i]!).toBeGreaterThan(distances[i - 1]!);
  });
});

describe("stepChemistrySimulation", () => {
  it("advances the tick counter", () => {
    const sim = createChemistrySimulation(11, 3);
    stepChemistrySimulation(sim, { chemistryMergeSteps: DEFAULT_CHEMISTRY_MERGE_STEPS });
    expect(sim.tick).toBe(1);
  });

  it("is deterministic for the same starting simulation", () => {
    const simA = createChemistrySimulation(11, 3);
    const simB = createChemistrySimulation(11, 3);
    for (let i = 0; i < 20; i++) {
      stepChemistrySimulation(simA, { chemistryMergeSteps: 50 });
      stepChemistrySimulation(simB, { chemistryMergeSteps: 50 });
    }
    expect(simA.bodies.map((b) => ({ id: b.id, mass: b.mass, x: b.x, y: b.y }))).toEqual(
      simB.bodies.map((b) => ({ id: b.id, mass: b.mass, x: b.x, y: b.y })),
    );
    expect(simA.mergeLog).toEqual(simB.mergeLog);
  });

  it("records a merge in mergeLog and reduces the body count when two planets are forced into contact", () => {
    const sim = createChemistrySimulation(11, 2);
    // Force the two planets onto a collision course regardless of the
    // orbit they were generated with, to exercise the merge path
    // directly rather than waiting on chance.
    // Placed far from the star (whose own contact radius is small but
    // non-zero) so only the two planets are in contact, not the star.
    const [p1, p2] = sim.bodies as [typeof sim.bodies[0], typeof sim.bodies[0]];
    sim.bodies = [
      { ...p1, x: 1000, y: 0, vx: 0, vy: 0 },
      { ...p2, x: 1000.001, y: 0, vx: 0, vy: 0 },
    ];
    const beforeCount = sim.bodies.length;
    stepChemistrySimulation(sim, { chemistryMergeSteps: 50 });
    expect(sim.bodies.length).toBeLessThan(beforeCount);
    expect(sim.mergeLog.length).toBe(1);
    expect(sim.mergeLog[0]!.combinedMass).toBeCloseTo(p1.mass + p2.mass, 6);
  });

  it("keeps the star's id stable across an ordinary tick with no merges", () => {
    const sim = createChemistrySimulation(11, 3);
    stepChemistrySimulation(sim, { chemistryMergeSteps: 50 });
    expect(sim.star.id).toBe(0);
  });

  it("produces finite positions and masses after many ticks", () => {
    const sim = createChemistrySimulation(23, 4);
    for (let i = 0; i < 30; i++) stepChemistrySimulation(sim, { chemistryMergeSteps: 50 });
    expect(Number.isFinite(sim.star.mass)).toBe(true);
    for (const body of sim.bodies) {
      expect(Number.isFinite(body.x)).toBe(true);
      expect(Number.isFinite(body.y)).toBe(true);
      expect(Number.isFinite(body.mass)).toBe(true);
    }
  });
});
