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
  nextRungWouldQualify,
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

// Shared defaults for tests that aren't themselves about habitability/
// rootSeed -- a real (if minimal) HabitabilityVerdict and a real
// deterministic seed, not a null/placeholder stand-in, since every
// PlanetHandoffPayload genuinely carries both.
const NO_WATER: import("./index").HabitabilityVerdict = { hasLiquidWaterSurface: false, note: "test fixture: no water present" };
const LIQUID_WATER: import("./index").HabitabilityVerdict = { hasLiquidWaterSurface: true, note: "test fixture: liquid water present" };
const DEFAULT_ROOT_SEED = 4242;

function realField(seed: number) {
  const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: RESOLUTION, steps: 200 });
  const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
  return { channels: field.channels, paramsA, paramsB };
}

describe("writePlanetHandoff / readPlanetHandoff", () => {
  it("round-trips a real field's channels and params exactly", () => {
    const { channels, paramsA, paramsB } = realField(11);
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 42, sourceLabel: "test", rootSeed: DEFAULT_ROOT_SEED, habitability: NO_WATER });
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
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 10, sourceLabel: "t", rootSeed: DEFAULT_ROOT_SEED, habitability: NO_WATER });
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
    }, paramsA, paramsB, mass: 5, sourceLabel: "t", rootSeed: DEFAULT_ROOT_SEED, habitability: NO_WATER });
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
    }, paramsA, paramsB, mass: 5, sourceLabel: "t", rootSeed: DEFAULT_ROOT_SEED, habitability: NO_WATER });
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
    }, paramsA, paramsB, mass: 1, sourceLabel: "t", rootSeed: DEFAULT_ROOT_SEED, habitability: NO_WATER };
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
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 1, sourceLabel: "t", rootSeed: DEFAULT_ROOT_SEED, habitability: NO_WATER });
    const sim = createDeepDiveSimulation(readPlanetHandoff(id)!);
    expect(sim.atmosphere).toBeNull();
  });

  it("round-trips a real atmosphere's field, params, seed, and tick exactly", () => {
    const { channels, paramsA, paramsB } = realField(11);
    const atmosphere = createAtmosphere(99);
    for (let i = 0; i < 10; i++) stepAtmosphere(atmosphere);
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 1, sourceLabel: "gas giant", atmosphere, rootSeed: DEFAULT_ROOT_SEED, habitability: NO_WATER });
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
    const id = writePlanetHandoff({ resolution: RESOLUTION, channels, paramsA, paramsB, mass: 1, sourceLabel: "gas giant", atmosphere, rootSeed: DEFAULT_ROOT_SEED, habitability: NO_WATER });
    const sim = createDeepDiveSimulation(readPlanetHandoff(id)!);
    for (let i = 0; i < 7; i++) stepDeepDiveSimulation(sim, { mutualCoupling: false, interferenceKind: "feed" });
    expect(sim.tick).toBe(7);
    expect(sim.atmosphere!.tick).toBe(7);
    for (const v of sim.atmosphere!.field.v) expect(Number.isFinite(v)).toBe(true);
  });
});

// Seed 0, mutualCoupling true, interferenceKind "kill", resolution 32,
// run for two real persistence-check windows (1000 ticks): found
// empirically (not guessed) to naturally reach a field structure that
// genuinely satisfies findLucaCandidateNiches's own real criteria --
// the same "known-good seed" approach this project's own biology tests
// already use (see luca.test.ts's seed 4182). Module-scoped (not
// nested in one describe block) since more than one describe below
// needs it.
function qualifyingSim(habitability: { hasLiquidWaterSurface: boolean; note: string }) {
  const seed = 0;
  const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: 32, mutualCoupling: true, interferenceKind: "kill" });
  const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
  const sim = createDeepDiveSimulation({
    resolution: 32,
    channels: {
      density: Array.from(field.channels.density),
      energy: Array.from(field.channels.energy),
      cohesion: Array.from(field.channels.cohesion),
      volatility: Array.from(field.channels.volatility),
    },
    paramsA,
    paramsB,
    mass: 1,
    sourceLabel: "t",
    rootSeed: seed,
    habitability,
  });
  for (let i = 0; i < PERSISTENCE_CHECK_STEPS * 2; i++) {
    stepDeepDiveSimulation(sim, { mutualCoupling: true, interferenceKind: "kill" });
  }
  return sim;
}

describe("the real physics-to-biology gate (habitability)", () => {
  it("a world with a real liquid-water surface, run long enough to reach a genuinely qualifying field structure, actually advances past substrate", () => {
    const sim = qualifyingSim(LIQUID_WATER);
    expect(sim.biology.rung).toBe("luca");
  });

  it("the EXACT SAME real field dynamics, run on a world with no liquid-water surface (a lava world, a frozen world, a gas giant), stays stuck at substrate -- the physical gate, not the chemistry's own structure, is what's blocking it", () => {
    const sim = qualifyingSim(NO_WATER);
    expect(sim.biology.rung).toBe("substrate");
  });

  it("nextRungWouldQualify tells the honest difference: true for the gated world (its real chemistry IS ready, physics is the only thing blocking it), independent of the habitability flag itself", () => {
    const gated = qualifyingSim(NO_WATER);
    expect(gated.biology.rung).toBe("substrate");
    expect(nextRungWouldQualify(gated)).toBe(true); // structurally ready, physically blocked
  });

  it("nextRungWouldQualify is false before any real persistence-confirmed structure exists at all", () => {
    const seed = 1;
    const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: RESOLUTION });
    const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
    const sim = createDeepDiveSimulation({
      resolution: RESOLUTION,
      channels: {
        density: Array.from(field.channels.density),
        energy: Array.from(field.channels.energy),
        cohesion: Array.from(field.channels.cohesion),
        volatility: Array.from(field.channels.volatility),
      },
      paramsA,
      paramsB,
      mass: 1,
      sourceLabel: "t",
      rootSeed: seed,
      habitability: LIQUID_WATER,
    });
    expect(sim.lastSystems).toBeNull();
    expect(nextRungWouldQualify(sim)).toBe(false);
  });

  it("biology never regresses: once advanced past substrate, it stays there even if later steps would no longer individuate a qualifying structure", () => {
    const sim = qualifyingSim(LIQUID_WATER);
    expect(sim.biology.rung).toBe("luca");
    const rungBefore = sim.biology.rung;
    for (let i = 0; i < PERSISTENCE_CHECK_STEPS; i++) {
      stepDeepDiveSimulation(sim, { mutualCoupling: true, interferenceKind: "kill" });
    }
    // Never demoted back to "substrate" -- rung is monotonic even though
    // nothing stops the real field's own structure from changing.
    expect(sim.biology.rung === rungBefore || sim.biology.rung === "leca" || sim.biology.rung === "multicellular" || sim.biology.rung === "sexual-reproduction" || sim.biology.rung === "sapience").toBe(true);
  });
});

describe("population/metabolism tracking is gated to real-cell rungs (leca and beyond)", () => {
  it("stays the untouched empty population while biology is stuck at substrate or luca -- there are no real cells yet for metabolism.ts to attach to", () => {
    const stuck = qualifyingSim(NO_WATER);
    expect(stuck.biology.rung).toBe("substrate");
    expect(stuck.population.organisms).toEqual([]);

    const reachedLuca = qualifyingSim(LIQUID_WATER);
    expect(reachedLuca.biology.rung).toBe("luca");
    expect(reachedLuca.population.organisms).toEqual([]);
  });

  it("once biology reaches leca, a further step computes a real population without throwing, using this exact window's own real globs/channels", () => {
    const sim = qualifyingSim(LIQUID_WATER);
    expect(sim.biology.rung).toBe("luca");
    // Force the rung forward for this test -- exercising the gated
    // wiring itself (hasRealCells/stepMetabolism get called and never
    // throw), not re-testing evolveOneRung's own real leca criteria,
    // which leca.test.ts already covers directly. Whether this
    // particular field happens to have any real LECA-candidate niches
    // at this exact tick is a separate, valid-either-way fact (same
    // "empty is a valid outcome" standard every rung in this project
    // is held to) -- not what this test is checking.
    sim.biology = { rung: "leca" };
    expect(() => {
      for (let i = 0; i < PERSISTENCE_CHECK_STEPS; i++) {
        stepDeepDiveSimulation(sim, { mutualCoupling: true, interferenceKind: "kill" });
      }
    }).not.toThrow();
    expect(Array.isArray(sim.population.organisms)).toBe(true);
    expect(typeof sim.population.nextId).toBe("number");
  });

  it("a real world that naturally reaches leca (no forcing) ends up with a genuinely tracked organism", () => {
    // Seed 9, same resolution/coupling/interference as qualifyingSim,
    // found empirically (not guessed, same discipline as qualifyingSim's
    // own seed 0) to naturally reach "leca" by its third real
    // persistence-check window (1500 ticks) -- this is the fully
    // natural path (no sim.biology override), end to end: real
    // evolveOneRung climbs substrate -> luca -> leca entirely from this
    // field's own evolving structure, and population tracking picks up
    // a real organism the moment it does.
    const seed = 9;
    const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: 32, mutualCoupling: true, interferenceKind: "kill" });
    const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
    const sim = createDeepDiveSimulation({
      resolution: 32,
      channels: {
        density: Array.from(field.channels.density),
        energy: Array.from(field.channels.energy),
        cohesion: Array.from(field.channels.cohesion),
        volatility: Array.from(field.channels.volatility),
      },
      paramsA,
      paramsB,
      mass: 1,
      sourceLabel: "t",
      rootSeed: seed,
      habitability: LIQUID_WATER,
    });
    for (let i = 0; i < PERSISTENCE_CHECK_STEPS * 3; i++) {
      stepDeepDiveSimulation(sim, { mutualCoupling: true, interferenceKind: "kill" });
    }
    expect(sim.biology.rung).toBe("leca");
    expect(sim.population.organisms.length).toBeGreaterThan(0);
    const tracked = sim.population.organisms[0]!;
    expect(tracked.alive).toBe(true);
    expect(tracked.energy).toBeGreaterThan(0);
    expect(tracked.energy).toBeLessThanOrEqual(tracked.energyCapacity);
  });
});

describe("live reproduction/lineage tracking is gated to sexual-reproduction and beyond", () => {
  it("stays unused (no pending seeds, no claimed ancestry) while biology is below sexual-reproduction", () => {
    const sim = qualifyingSim(LIQUID_WATER);
    expect(sim.biology.rung).toBe("luca");
    expect(sim.lineage.pendingSeeds).toEqual([]);
    expect(sim.population.organisms.every((o) => o.parentIds === undefined)).toBe(true);
    expect(sim.speciation.candidates).toEqual([]);
    expect(sim.speciation.confirmed).toEqual([]);
  });

  it("once biology reaches sexual-reproduction, a further step computes real lineage state without throwing, using this exact window's own real globs/channels", () => {
    // Same forcing convention as the leca test above -- exercising the
    // gated wiring itself (rungAtLeast/stepLineage get called and never
    // throw on real data), not re-testing findSexualReproductionCandidates's
    // own criteria, which sexual-reproduction.test.ts already covers.
    // Whether THIS particular seed/tick happens to have a real,
    // currently-tracked encounter pair right now is a separate,
    // valid-either-way fact (per this project's own biodiversity
    // survey, a world with ANY sexual-reproduction candidate at all is
    // already rare) -- not what this test is checking.
    const sim = qualifyingSim(LIQUID_WATER);
    sim.biology = { rung: "sexual-reproduction" };
    expect(() => {
      for (let i = 0; i < PERSISTENCE_CHECK_STEPS * 2; i++) {
        stepDeepDiveSimulation(sim, { mutualCoupling: true, interferenceKind: "kill" });
      }
    }).not.toThrow();
    expect(Array.isArray(sim.lineage.pendingSeeds)).toBe(true);
    expect(typeof sim.lineage.nextSeedId).toBe("number");
    expect(Array.isArray(sim.population.organisms)).toBe(true);
    // Same honest standard as lineage itself just above: exercising the
    // gated wiring (stepSpeciation gets called and never throws on real
    // data), not asserting this particular seed/tick produced a real
    // divergence -- see @biology/speciation's own header comment on how
    // rare real, confirmable divergence is expected to be.
    expect(Array.isArray(sim.speciation.candidates)).toBe(true);
    expect(Array.isArray(sim.speciation.confirmed)).toBe(true);
  });
});
