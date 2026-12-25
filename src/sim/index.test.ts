import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import type { ChemicalBody } from "@cosmos/chemical-bodies";
import { individuatePlanetField } from "@cosmos/planet-field";
import { deriveWorldParams, generateOriginField } from "@ias/index";
import { createWorld } from "./index";

const RESOLUTION = 20;

function chemicalBodyFor(seed: number, mass = 100): ChemicalBody {
  const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: RESOLUTION, steps: 300 });
  const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
  return { id: 1, mass, x: 0, y: 0, vx: 0, vy: 0, chemistry: { channels: field.channels, paramsA, paramsB, mass } };
}

describe("createWorld", () => {
  describe("without a planet (original, unconnected-field behavior)", () => {
    it("is fully deterministic for a given rootSeed and label", () => {
      const a = createWorld({ rootSeed: 42, label: "a" });
      const b = createWorld({ rootSeed: 42, label: "a" });
      for (const channel of ["density", "energy", "cohesion", "volatility"] as const) {
        expect(Array.from(a.originField.channels[channel])).toEqual(Array.from(b.originField.channels[channel]));
      }
      expect(a.biology).toEqual(b.biology);
    });

    it("labels the world with the given rootSeed/label", () => {
      const { world } = createWorld({ rootSeed: 7, label: "my-world" });
      expect(world).toEqual({ rootSeed: 7, label: "my-world" });
    });

    it("omits the label when none is given, matching WorldId's own optional field", () => {
      const { world } = createWorld({ rootSeed: 7 });
      expect(world).toEqual({ rootSeed: 7 });
    });

    it("still returns a fresh, empty WorldState (tick 0, no npcs)", () => {
      const { state } = createWorld({ rootSeed: 1 });
      expect(state.tick).toBe(0);
      expect(state.npcs).toEqual([]);
    });

    it("actually evaluates biology now, rather than leaving it untouched", () => {
      // Previously createWorld never called biology/ at all. Whatever
      // the outcome, `biology.rung` must be a real, defined value --
      // the specific rung depends on generateOriginField's production
      // defaults (2500 steps) producing a structure that may or may
      // not clear "luca", which this test doesn't assume either way.
      const { biology } = createWorld({ rootSeed: 1 });
      expect(biology.rung).toBeDefined();
      expect(["substrate", "luca", "leca", "multicellular", "sexual-reproduction", "sapience"]).toContain(biology.rung);
    });
  });

  describe("with a planet (individuatePlanetField bridge)", () => {
    it("produces the same OriginField individuatePlanetField would produce directly for the same body and options", () => {
      // This is the real wiring check: createWorld's planet path must
      // actually delegate to individuatePlanetField, not a parallel
      // reimplementation that could silently diverge from it.
      const body = chemicalBodyFor(11);
      const { world, originField } = createWorld({
        rootSeed: 3,
        label: "planet-world",
        planet: { body, tick: 5, persistenceCheckSteps: 40 },
      });
      const expected = individuatePlanetField(body, { world, tick: 5, persistenceCheckSteps: 40 });
      for (const channel of ["density", "energy", "cohesion", "volatility"] as const) {
        expect(Array.from(originField.channels[channel])).toEqual(Array.from(expected.channels[channel]));
      }
      expect(originField.globs).toEqual(expected.globs);
    });

    it("is grounded in the planet's own chemistry, not a fresh independent field for the same rootSeed", () => {
      const body = chemicalBodyFor(12);
      const withoutPlanet = createWorld({ rootSeed: 3 });
      const withPlanet = createWorld({ rootSeed: 3, planet: { body, tick: 0, persistenceCheckSteps: 40 } });
      expect(Array.from(withPlanet.originField.channels.density)).not.toEqual(
        Array.from(withoutPlanet.originField.channels.density),
      );
    });

    it("two different planets produce two different worlds from the same rootSeed", () => {
      const bodyA = chemicalBodyFor(13);
      const bodyB = chemicalBodyFor(14);
      const worldA = createWorld({ rootSeed: 9, planet: { body: bodyA, tick: 0, persistenceCheckSteps: 40 } });
      const worldB = createWorld({ rootSeed: 9, planet: { body: bodyB, tick: 0, persistenceCheckSteps: 40 } });
      expect(Array.from(worldA.originField.channels.density)).not.toEqual(Array.from(worldB.originField.channels.density));
    });

    it("still evaluates biology against the planet-derived field", () => {
      const body = chemicalBodyFor(15);
      const { biology } = createWorld({ rootSeed: 1, planet: { body, tick: 0, persistenceCheckSteps: 40 } });
      expect(["substrate", "luca", "leca", "multicellular", "sexual-reproduction", "sapience"]).toContain(biology.rung);
    });
  });
});
