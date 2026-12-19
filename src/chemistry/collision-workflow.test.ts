import { describe, expect, it } from "vitest";
import { createChemistrySimulation } from "./index";
import {
  advanceChemistryToContact,
  commitCollisionOutcome,
  inspectCollision,
  loadCollisionCheckpoint,
  restoreCollisionCheckpoint,
} from "./collision-workflow";

function approachingSimulation() {
  const simulation = createChemistrySimulation(41, 2);
  const [a, b] = simulation.bodies;
  simulation.star = { ...simulation.star, x: 10000, y: 10000, vx: 0, vy: 0 };
  simulation.bodies = [
    { ...a!, x: -10, y: 0, vx: 100, vy: 0 },
    { ...b!, x: 10, y: 0, vx: -100, vy: 0 },
  ];
  return simulation;
}

describe("pause-at-contact workflow", () => {
  it("finds swept first contact before penetration and freezes a complete versioned checkpoint", () => {
    const simulation = approachingSimulation();
    const checkpoint = advanceChemistryToContact(simulation, { dt: 1, chemistryMergeSteps: 10 });
    expect(checkpoint).not.toBeNull();
    expect(checkpoint!.version).toBe(1);
    expect(checkpoint!.stepFraction).toBeGreaterThan(0);
    expect(checkpoint!.stepFraction).toBeLessThan(1);
    expect(checkpoint!.estimatedContactFraction).toBeGreaterThanOrEqual(checkpoint!.stepFraction);
    expect(checkpoint!.contacts.map(({ aId, bId }) => [aId, bId])).toEqual([[1, 2]]);
    const a = simulation.bodies.find((body) => body.id === 1)!;
    const b = simulation.bodies.find((body) => body.id === 2)!;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0);
    expect(checkpoint!.bodies).toHaveLength(3);
    expect(checkpoint!.bodies.find((body) => body.id === 1)!.chemistry.channels).toEqual(
      Object.fromEntries(Object.entries(a.chemistry.channels).map(([name, values]) => [name, Array.from(values)])),
    );
    expect(checkpoint!.bodies[0]!.notModeled.shapeAttitudeSpinAndInertia).toBeNull();
    expect(checkpoint!.chemistryStatus).toBe("unresolved chemistry/no supported reaction");
    expect(checkpoint!.handbackLedger.massAfter).toBe(checkpoint!.handbackLedger.massBefore);
    expect(checkpoint!.handbackLedger.momentumAfter).toEqual(checkpoint!.handbackLedger.momentumBefore);
    expect(Object.isFrozen(checkpoint!.bodies[0]!.chemistry.channels)).toBe(true);
    const channel = Object.values(checkpoint!.bodies[0]!.chemistry.channels)[0]!;
    expect(Object.isFrozen(channel)).toBe(true);
  });

  it("replays deterministically and keeps ambient chemistry unresolved", () => {
    const first = approachingSimulation();
    const second = approachingSimulation();
    const a = advanceChemistryToContact(first, { dt: 1, chemistryMergeSteps: 10 });
    const b = advanceChemistryToContact(second, { dt: 1, chemistryMergeSteps: 10 });
    expect(a).toEqual(b);
    expect(a!.chemistryStatus).toContain("unresolved");
    expect(inspectCollision(a!).unchangedInventory).toBe(true);
  });

  it("requires inspection and atomically restores exact unchanged remnants once", () => {
    const simulation = approachingSimulation();
    const checkpoint = advanceChemistryToContact(simulation, { dt: 1, chemistryMergeSteps: 10 })!;
    const committed = new Set<string>();
    const inspection = inspectCollision(checkpoint);
    const massBefore = simulation.star.mass + simulation.bodies.reduce((sum, body) => sum + body.mass, 0);
    const momentumBefore = simulation.star.vx * simulation.star.mass + simulation.bodies.reduce((sum, body) => sum + body.vx * body.mass, 0);
    const ignored = commitCollisionOutcome(simulation, inspection, committed);
    const massAfter = simulation.star.mass + simulation.bodies.reduce((sum, body) => sum + body.mass, 0);
    const momentumAfter = simulation.star.vx * simulation.star.mass + simulation.bodies.reduce((sum, body) => sum + body.vx * body.mass, 0);
    expect(ignored).toEqual(["1:2"]);
    expect(massAfter).toBe(massBefore);
    expect(momentumAfter).toBeCloseTo(momentumBefore, 8);
    expect(simulation.bodies).toHaveLength(2);
    expect(() => commitCollisionOutcome(simulation, inspection, committed)).toThrow("already committed");
    const next = advanceChemistryToContact(simulation, { dt: 1, chemistryMergeSteps: 10 }, new Set(ignored));
    expect(next).toBeNull();
  });

  it("rejects a stale checkpoint without partially committing it", () => {
    const simulation = approachingSimulation();
    const checkpoint = advanceChemistryToContact(simulation, { dt: 1, chemistryMergeSteps: 10 })!;
    simulation.tick += 1;
    const committed = new Set<string>();
    expect(() => commitCollisionOutcome(simulation, inspectCollision(checkpoint), committed)).toThrow("state changed");
    expect(committed.size).toBe(0);
  });

  it("queues simultaneous contacts deterministically", () => {
    const simulation = approachingSimulation();
    simulation.star = { ...simulation.star, x: 0, y: 0 };
    simulation.bodies = simulation.bodies.map((body) => ({ ...body, x: 0, y: 0, vx: 0, vy: 0 }));
    const checkpoint = advanceChemistryToContact(simulation, { dt: 1, chemistryMergeSteps: 10 });
    expect(checkpoint!.contacts.map(({ aId, bId }) => [aId, bId])).toEqual([[0, 1], [0, 2], [1, 2]]);
  });

  it("autosave snapshots can be loaded and restored into a matching system", () => {
    const simulation = approachingSimulation();
    const checkpoint = advanceChemistryToContact(simulation, { dt: 1, chemistryMergeSteps: 10 })!;
    const loaded = loadCollisionCheckpoint(JSON.stringify(checkpoint));
    expect(loaded).toEqual(checkpoint);
    expect(loadCollisionCheckpoint("{broken")).toBeNull();
    const restored = createChemistrySimulation(41, 2);
    expect(restoreCollisionCheckpoint(restored, loaded!)).toBe(true);
    expect(restored.tick).toBe(simulation.tick);
    expect(restored.bodies).toEqual(simulation.bodies);
  });

  it("restores provenance and body count after a prior legacy merge", () => {
    const simulation = approachingSimulation();
    simulation.star = { ...simulation.star, x: 0, y: 0 };
    simulation.bodies = [{ ...simulation.bodies[0]!, x: 0, y: 0, vx: 0, vy: 0 }];
    simulation.mergeLog.push({
      tick: 2,
      absorbedId: 2,
      survivorId: 1,
      absorbedMass: 30,
      survivorMassBefore: 40,
      combinedMass: 70,
      presets: { absorbedPresetA: "coral", absorbedPresetB: "coral" },
    });
    const checkpoint = advanceChemistryToContact(simulation, { dt: 1, chemistryMergeSteps: 10 })!;
    const restored = createChemistrySimulation(41, 2);
    expect(restoreCollisionCheckpoint(restored, checkpoint)).toBe(true);
    expect(restored.bodies).toEqual(simulation.bodies);
    expect(restored.mergeLog).toEqual(simulation.mergeLog);
  });
});
