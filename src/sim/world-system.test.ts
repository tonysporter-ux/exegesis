import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import type { ChemicalBody } from "@cosmos/chemical-bodies";
import { deriveWorldParams, generateOriginField } from "@ias/index";
import { createWorldSystem, stepWorldSystem, type WorldSystemOptions } from "./world-system";

const RESOLUTION = 20;

function chemicalBodyFor(id: number, seed: number, mass: number, x: number, y: number, vx = 0, vy = 0): ChemicalBody {
  const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: RESOLUTION, steps: 300 });
  const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
  return { id, mass, x, y, vx, vy, chemistry: { channels: field.channels, paramsA, paramsB, mass } };
}

const BASE_OPTIONS: WorldSystemOptions = {
  orbit: { g: 1, dt: 1 },
  merge: { resolution: RESOLUTION, chemistryMergeSteps: 10 },
  planetField: { persistenceCheckSteps: 40 },
};

describe("createWorldSystem", () => {
  it("starts at tick 0 with an empty mergeLog and one World per body", () => {
    const bodies = [chemicalBodyFor(1, 11, 100, 0, 0), chemicalBodyFor(2, 29, 50, 500, 0)];
    const system = createWorldSystem(bodies, BASE_OPTIONS);
    expect(system.tick).toBe(0);
    expect(system.mergeLog).toEqual([]);
    expect(system.bodies).toEqual(bodies);
    expect(system.worlds.size).toBe(2);
    expect(system.worlds.has(1)).toBe(true);
    expect(system.worlds.has(2)).toBe(true);
  });

  it("each planet's World genuinely reflects its own chemistry, not a shared/default one", () => {
    const bodies = [chemicalBodyFor(1, 11, 100, 0, 0), chemicalBodyFor(2, 29, 50, 500, 0)];
    const system = createWorldSystem(bodies, BASE_OPTIONS);
    const worldA = system.worlds.get(1)!;
    const worldB = system.worlds.get(2)!;
    expect(Array.from(worldA.originField.channels.density)).not.toEqual(Array.from(worldB.originField.channels.density));
  });
});

describe("stepWorldSystem", () => {
  it("advances tick by exactly 1 per call", () => {
    const bodies = [chemicalBodyFor(1, 11, 100, 0, 0), chemicalBodyFor(2, 29, 50, 500, 0)];
    let system = createWorldSystem(bodies, BASE_OPTIONS);
    system = stepWorldSystem(system, BASE_OPTIONS);
    expect(system.tick).toBe(1);
    system = stepWorldSystem(system, BASE_OPTIONS);
    expect(system.tick).toBe(2);
  });

  describe("when nothing merges", () => {
    it("leaves mergeLog empty and keeps the same body count", () => {
      const bodies = [chemicalBodyFor(1, 11, 100, 0, 0), chemicalBodyFor(2, 29, 50, 500, 0)];
      let system = createWorldSystem(bodies, BASE_OPTIONS);
      system = stepWorldSystem(system, BASE_OPTIONS);
      expect(system.mergeLog).toEqual([]);
      expect(system.bodies.length).toBe(2);
    });

    it("carries each unaffected planet's World forward as the EXACT SAME object, not a recomputed equal one", () => {
      // This is the real behavioral contract of this module: a planet
      // whose chemistry didn't change must not be re-individuated.
      // Reference equality (toBe), not value equality, is the only
      // way to actually prove that -- a recomputed-but-happens-to-match
      // World would pass a toEqual check while still being the wasted
      // work this module exists to avoid.
      const bodies = [chemicalBodyFor(1, 11, 100, 0, 0), chemicalBodyFor(2, 29, 50, 500, 0)];
      let system = createWorldSystem(bodies, BASE_OPTIONS);
      const worldBefore1 = system.worlds.get(1)!;
      const worldBefore2 = system.worlds.get(2)!;
      system = stepWorldSystem(system, BASE_OPTIONS);
      expect(system.worlds.get(1)).toBe(worldBefore1);
      expect(system.worlds.get(2)).toBe(worldBefore2);
    });

    it("keeps carrying the same World forward across many ticks with nothing to merge", () => {
      const bodies = [chemicalBodyFor(1, 11, 100, 0, 0), chemicalBodyFor(2, 29, 50, 500, 0)];
      let system = createWorldSystem(bodies, BASE_OPTIONS);
      const worldBefore = system.worlds.get(1)!;
      for (let i = 0; i < 5; i++) system = stepWorldSystem(system, BASE_OPTIONS);
      expect(system.tick).toBe(5);
      expect(system.mergeLog).toEqual([]);
      expect(system.worlds.get(1)).toBe(worldBefore);
    });
  });

  describe("when two planets merge", () => {
    function collidingBodies(): ChemicalBody[] {
      const a = chemicalBodyFor(1, 11, 100, 0, 0);
      const b = chemicalBodyFor(2, 29, 50, 0, 0);
      // On top of each other -- guaranteed contact on the very first
      // step, the same fixture chemical-bodies.test.ts itself uses for
      // this, not sensitive to the exact bodyRadius scaling constant.
      return [a, { ...b, x: 0, y: 0 }];
    }

    it("merges to one body and records exactly one mergeLog entry", () => {
      let system = createWorldSystem(collidingBodies(), BASE_OPTIONS);
      system = stepWorldSystem(system, BASE_OPTIONS);
      expect(system.bodies.length).toBe(1);
      expect(system.mergeLog.length).toBe(1);
      expect(system.mergeLog[0]!.a.id).toBe(1);
      expect(system.mergeLog[0]!.b.id).toBe(2);
    });

    it("gives the survivor a freshly recomputed World, not either parent's carried-forward one", () => {
      let system = createWorldSystem(collidingBodies(), BASE_OPTIONS);
      const worldBefore1 = system.worlds.get(1)!;
      const worldBefore2 = system.worlds.get(2)!;
      system = stepWorldSystem(system, BASE_OPTIONS);
      const survivorId = system.bodies[0]!.id;
      const survivorWorld = system.worlds.get(survivorId)!;
      expect(survivorWorld).not.toBe(worldBefore1);
      expect(survivorWorld).not.toBe(worldBefore2);
      // Its field reflects the real merged chemistry, not either
      // parent's pre-merge chemistry.
      expect(Array.from(survivorWorld.originField.channels.density)).not.toEqual(
        Array.from(worldBefore1.originField.channels.density),
      );
    });

    it("removes the absorbed planet's World entry; only the survivor's id remains", () => {
      let system = createWorldSystem(collidingBodies(), BASE_OPTIONS);
      system = stepWorldSystem(system, BASE_OPTIONS);
      expect(system.worlds.size).toBe(1);
      const survivorId = system.bodies[0]!.id;
      expect(system.worlds.has(survivorId)).toBe(true);
    });

    it("keeps accumulating mergeLog across later ticks instead of losing earlier entries", () => {
      let system = createWorldSystem(collidingBodies(), BASE_OPTIONS);
      system = stepWorldSystem(system, BASE_OPTIONS); // the merge happens here
      expect(system.mergeLog.length).toBe(1);
      system = stepWorldSystem(system, BASE_OPTIONS); // only one body left, nothing to merge
      expect(system.mergeLog.length).toBe(1);
      expect(system.bodies.length).toBe(1);
    });
  });

  it("is fully deterministic across an identical run from scratch", () => {
    const makeSystem = () => createWorldSystem(
      [chemicalBodyFor(1, 11, 100, 0, 0, 0.05, 0), chemicalBodyFor(2, 29, 50, 3, 0, -0.05, 0)],
      BASE_OPTIONS,
    );
    let systemA = makeSystem();
    let systemB = makeSystem();
    for (let i = 0; i < 3; i++) {
      systemA = stepWorldSystem(systemA, BASE_OPTIONS);
      systemB = stepWorldSystem(systemB, BASE_OPTIONS);
    }
    expect(systemA.tick).toBe(systemB.tick);
    expect(systemA.bodies).toEqual(systemB.bodies);
    expect(systemA.mergeLog).toEqual(systemB.mergeLog);
    for (const [id, world] of systemA.worlds) {
      const other = systemB.worlds.get(id)!;
      expect(Array.from(world.originField.channels.density)).toEqual(Array.from(other.originField.channels.density));
      expect(world.biology).toEqual(other.biology);
    }
  });
});
