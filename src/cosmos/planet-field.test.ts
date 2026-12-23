import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { deriveWorldParams, generateOriginField } from "@ias/index";
import type { ChemicalBody } from "./chemical-bodies";
import { individuatePlanetField } from "./planet-field";

// Small resolution and few steps purely for test speed -- mirrors the
// same tradeoff chemical-bodies.test.ts and ias/index.test.ts already
// make; determinism and shape guarantees don't depend on patterns
// being fully production-converged.
const RESOLUTION = 20;
const PERSISTENCE_STEPS = 40;

function chemicalBodyFor(seed: number, mass = 100): ChemicalBody {
  const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: RESOLUTION, steps: 300 });
  const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
  return { id: 1, mass, x: 0, y: 0, vx: 0, vy: 0, chemistry: { channels: field.channels, paramsA, paramsB, mass } };
}

describe("individuatePlanetField", () => {
  it("returns a field of the body's own resolution, recovered from the channel data", () => {
    const body = chemicalBodyFor(1);
    const field = individuatePlanetField(body, { world: { rootSeed: 999 }, tick: 0, persistenceCheckSteps: PERSISTENCE_STEPS });
    expect(field.resolution).toBe(RESOLUTION);
    for (const channel of ["density", "energy", "cohesion", "volatility"] as const) {
      expect(field.channels[channel].length).toBe(RESOLUTION * RESOLUTION);
    }
  });

  it("labels the result with the caller's world, not the body's original seed", () => {
    const body = chemicalBodyFor(2);
    const field = individuatePlanetField(body, { world: { rootSeed: 777, label: "planet-two" }, tick: 0, persistenceCheckSteps: PERSISTENCE_STEPS });
    expect(field.world).toEqual({ rootSeed: 777, label: "planet-two" });
  });

  it("is fully deterministic given the same body and options", () => {
    const body = chemicalBodyFor(3);
    const fieldA = individuatePlanetField(body, { world: { rootSeed: 1 }, tick: 0, persistenceCheckSteps: PERSISTENCE_STEPS });
    const fieldB = individuatePlanetField(body, { world: { rootSeed: 1 }, tick: 0, persistenceCheckSteps: PERSISTENCE_STEPS });
    for (const channel of ["density", "energy", "cohesion", "volatility"] as const) {
      expect(Array.from(fieldA.channels[channel])).toEqual(Array.from(fieldB.channels[channel]));
    }
    expect(fieldA.globs).toEqual(fieldB.globs);
  });

  it("does not mutate the body's own chemistry channels", () => {
    const body = chemicalBodyFor(4);
    const before = {
      density: Array.from(body.chemistry.channels.density),
      energy: Array.from(body.chemistry.channels.energy),
      cohesion: Array.from(body.chemistry.channels.cohesion),
      volatility: Array.from(body.chemistry.channels.volatility),
    };
    individuatePlanetField(body, { world: { rootSeed: 1 }, tick: 0, persistenceCheckSteps: PERSISTENCE_STEPS });
    expect(Array.from(body.chemistry.channels.density)).toEqual(before.density);
    expect(Array.from(body.chemistry.channels.energy)).toEqual(before.energy);
    expect(Array.from(body.chemistry.channels.cohesion)).toEqual(before.cohesion);
    expect(Array.from(body.chemistry.channels.volatility)).toEqual(before.volatility);
  });

  it("two planets generated from different seeds individuate into different fields", () => {
    const bodyA = chemicalBodyFor(5);
    const bodyB = chemicalBodyFor(6);
    const fieldA = individuatePlanetField(bodyA, { world: { rootSeed: 1 }, tick: 0, persistenceCheckSteps: PERSISTENCE_STEPS });
    const fieldB = individuatePlanetField(bodyB, { world: { rootSeed: 1 }, tick: 0, persistenceCheckSteps: PERSISTENCE_STEPS });
    expect(Array.from(fieldA.channels.density)).not.toEqual(Array.from(fieldB.channels.density));
  });

  it("returns the body's current chemistry snapshot (equal in value, but a distinct array), matching generateOriginField's own convention of returning the detection-time state, not the post-persistence-check one", () => {
    // Confirmed by reading generateOriginField's own tail: its returned
    // `channels` is likewise the pre-persistence-check snapshot, not
    // the field after the forward persistence run -- the forward steps
    // exist only to test whether detected structure holds up, not to
    // advance what's reported as "the field". A planet's current
    // chemistry already reflects everything that's happened to it so
    // far (orbital ticks, prior merges); this function's job is to
    // individuate that state, not silently advance it further.
    const body = chemicalBodyFor(7);
    const field = individuatePlanetField(body, { world: { rootSeed: 1 }, tick: 0, persistenceCheckSteps: PERSISTENCE_STEPS });
    expect(Array.from(field.channels.density)).toEqual(Array.from(body.chemistry.channels.density));
    expect(field.channels.density).not.toBe(body.chemistry.channels.density);
  });

  it("actually uses the forward-stepped later snapshot for persistence, not just the early one twice", () => {
    // If the wiring accidentally fed individuateChannels the same
    // (channels, channels) pair instead of (channels, laterChannels),
    // every detected region would trivially score as maximally
    // persistent (comparing a snapshot to itself can't disagree with
    // itself) -- a different persistenceCheckSteps count wouldn't
    // change anything. Real forward dynamics should make the result
    // sensitive to how far it steps.
    const body = chemicalBodyFor(9);
    const shortField = individuatePlanetField(body, { world: { rootSeed: 1 }, tick: 0, persistenceCheckSteps: 2 });
    const longField = individuatePlanetField(body, { world: { rootSeed: 1 }, tick: 0, persistenceCheckSteps: 200 });
    expect(shortField.globs).not.toEqual(longField.globs);
  });

  it("rejects a channel array whose length is not a perfect square", () => {
    const body = chemicalBodyFor(8);
    const malformed: ChemicalBody = {
      ...body,
      chemistry: { ...body.chemistry, channels: { ...body.chemistry.channels, density: new Float64Array(7) } },
    };
    expect(() =>
      individuatePlanetField(malformed, { world: { rootSeed: 1 }, tick: 0, persistenceCheckSteps: PERSISTENCE_STEPS }),
    ).toThrow(/not a perfect square/);
  });
});
