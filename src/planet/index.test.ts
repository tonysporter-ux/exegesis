import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField, deriveWorldParams, PERSISTENCE_CHECK_STEPS } from "@ias/index";
import { createAtmosphere, stepAtmosphere } from "@atmosphere/index";
import {
  writePlanetHandoff,
  readPlanetHandoff,
  createDeepDiveSimulation,
  stepDeepDiveSimulation,
  currentChannels,
} from "./index";

function fakeLocalStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
}

// This project's vitest config runs in a plain Node environment (no
// jsdom), which has no `window`. Install a minimal real stand-in for
// localStorage so writePlanetHandoff/readPlanetHandoff exercise real
// storage round-tripping here rather than being skipped or mocked away.
(globalThis as unknown as { window: { localStorage: ReturnType<typeof fakeLocalStorage> } }).window = {
  localStorage: fakeLocalStorage(),
};

const RESOLUTION = 12;

function realField(seed: number) {
  const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: RESOLUTION, steps: 200 });
  const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
  return { channels: field.channels, paramsA, paramsB };
}

describe("writePlanetHandoff / readPlanetHandoff", () => {
  it("round-trips a real field's channels and params exactly", () => {
    const { channels, paramsA, paramsB } = realField(11);
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 42, sourceLabel: "test" });
    const read = readPlanetHandoff(id);
    expect(read).not.toBeNull();
    expect(read!.resolution).toBe(RESOLUTION);
    expect(read!.mass).toBe(42);
    expect(read!.paramsA).toEqual(paramsA);
    expect(read!.channels.density).toEqual(Array.from(channels.density));
  });

  it("returns null for an id that was never written", () => {
    expect(readPlanetHandoff("nonexistent-id")).toBeNull();
  });
});

describe("createDeepDiveSimulation", () => {
  it("reconstructs the exact same channel values the payload carried", () => {
    const { channels, paramsA, paramsB } = realField(11);
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 10, sourceLabel: "t" });
    const payload = readPlanetHandoff(id)!;
    const sim = createDeepDiveSimulation(payload);
    expect(Array.from(currentChannels(sim).density)).toEqual(Array.from(channels.density));
    expect(Array.from(currentChannels(sim).volatility)).toEqual(Array.from(channels.volatility));
  });
});

describe("stepDeepDiveSimulation", () => {
  it("advances tick and keeps channel values finite over many steps", () => {
    const { channels, paramsA, paramsB } = realField(29);
    const sim = createDeepDiveSimulation({ resolution: RESOLUTION, channels: {
      density: Array.from(channels.density), energy: Array.from(channels.energy),
      cohesion: Array.from(channels.cohesion), volatility: Array.from(channels.volatility),
    }, paramsA, paramsB, mass: 5, sourceLabel: "t" });
    for (let i = 0; i < 400; i++) stepDeepDiveSimulation(sim, { mutualCoupling: false, interferenceKind: "feed" });
    expect(sim.tick).toBe(400);
    for (const arr of Object.values(currentChannels(sim))) {
      for (const v of arr) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("produces a confirmed systems snapshot after enough ticks", () => {
    const { channels, paramsA, paramsB } = realField(29);
    const sim = createDeepDiveSimulation({ resolution: RESOLUTION, channels: {
      density: Array.from(channels.density), energy: Array.from(channels.energy),
      cohesion: Array.from(channels.cohesion), volatility: Array.from(channels.volatility),
    }, paramsA, paramsB, mass: 5, sourceLabel: "t" });
    for (let i = 0; i < PERSISTENCE_CHECK_STEPS * 2 + 5; i++) {
      stepDeepDiveSimulation(sim, { mutualCoupling: true, interferenceKind: "kill" });
    }
    expect(sim.lastSystems).not.toBeNull();
    expect(Array.isArray(sim.lastSystems!.globs)).toBe(true);
  });

  it("is deterministic for the same starting payload and options", () => {
    const { channels, paramsA, paramsB } = realField(7);
    const base = { resolution: RESOLUTION, channels: {
      density: Array.from(channels.density), energy: Array.from(channels.energy),
      cohesion: Array.from(channels.cohesion), volatility: Array.from(channels.volatility),
    }, paramsA, paramsB, mass: 1, sourceLabel: "t" };
    const simA = createDeepDiveSimulation(base);
    const simB = createDeepDiveSimulation(base);
    for (let i = 0; i < 50; i++) {
      stepDeepDiveSimulation(simA, { mutualCoupling: true, interferenceKind: "feed" });
      stepDeepDiveSimulation(simB, { mutualCoupling: true, interferenceKind: "feed" });
    }
    expect(Array.from(currentChannels(simA).density)).toEqual(Array.from(currentChannels(simB).density));
  });
});

describe("atmosphere handoff (gas giants only)", () => {
  it("createDeepDiveSimulation has no atmosphere when the payload carries none (every rocky body)", () => {
    const { channels, paramsA, paramsB } = realField(11);
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 1, sourceLabel: "t" });
    const sim = createDeepDiveSimulation(readPlanetHandoff(id)!);
    expect(sim.atmosphere).toBeNull();
  });

  it("round-trips a real atmosphere's field, params, seed, and tick exactly", () => {
    const { channels, paramsA, paramsB } = realField(11);
    const atmosphere = createAtmosphere(99);
    for (let i = 0; i < 10; i++) stepAtmosphere(atmosphere);
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 1, sourceLabel: "gas giant", atmosphere });
    const payload = readPlanetHandoff(id)!;
    expect(payload.atmosphere).toBeDefined();
    expect(payload.atmosphere!.tick).toBe(10);
    expect(payload.atmosphere!.seed).toBe(atmosphere.seed);
    expect(payload.atmosphere!.u).toEqual(Array.from(atmosphere.field.u));

    const sim = createDeepDiveSimulation(payload);
    expect(sim.atmosphere).not.toBeNull();
    expect(sim.atmosphere!.tick).toBe(10);
    expect(Array.from(sim.atmosphere!.field.u)).toEqual(Array.from(atmosphere.field.u));
  });

  it("stepDeepDiveSimulation keeps advancing the atmosphere's own tick count alongside the interior chemistry", () => {
    const { channels, paramsA, paramsB } = realField(11);
    const atmosphere = createAtmosphere(5);
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 1, sourceLabel: "gas giant", atmosphere });
    const sim = createDeepDiveSimulation(readPlanetHandoff(id)!);
    for (let i = 0; i < 7; i++) stepDeepDiveSimulation(sim, { mutualCoupling: false, interferenceKind: "feed" });
    expect(sim.tick).toBe(7);
    expect(sim.atmosphere!.tick).toBe(7);
    for (const v of sim.atmosphere!.field.v) expect(Number.isFinite(v)).toBe(true);
  });
});
