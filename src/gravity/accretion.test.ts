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
import { materialDef, isMolten, dominantMaterial, surfaceMaterial, materialLayers, AMBIENT_TEMPERATURE_K, materialLabel, surfaceLabel } from "./materials";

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

  it("every particle starts as 100% one real material, and the star is hydrogen-helium gas", () => {
    const sim = createAccretionSimulation(11, 20);
    expect(sim.bodies[0]!.composition).toEqual([{ material: "hydrogen-helium gas", massFraction: 1 }]);
    for (const body of sim.bodies.slice(1)) {
      expect(body.composition).toHaveLength(1);
      expect(body.composition[0]!.massFraction).toBe(1);
    }
  });

  it("particles start at real ambient temperature; anything but gas starts solid (hydrogen-helium gas's real melting point is far below ambient, so it's correctly always gaseous)", () => {
    const sim = createAccretionSimulation(11, 20);
    for (const body of sim.bodies.slice(1)) {
      expect(body.temperatureK).toBe(AMBIENT_TEMPERATURE_K);
      const material = dominantMaterial(body.composition);
      expect(isMolten(body.composition, body.temperatureK)).toBe(material === "hydrogen-helium gas");
    }
  });

  it("a denser-material particle is physically smaller than a less-dense one of the same mass", () => {
    const sim = createAccretionSimulation(11, 40);
    const particles = sim.bodies.slice(1);
    const densities = particles.map((b) => ({ b, density: materialDef(dominantMaterial(b.composition)).density }));
    const densest = densities.reduce((a, c) => (c.density > a.density ? c : a));
    const sparsest = densities.reduce((a, c) => (c.density < a.density ? c : a));
    if (densest.density !== sparsest.density) {
      expect(densest.b.radius).toBeLessThan(sparsest.b.radius);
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

  it("a real merge combines both parents' compositions by mass, not resetting to a single material", () => {
    const sim = createAccretionSimulation(11, MIN_ACCRETION_PARTICLES);
    const [p1, p2, ...rest] = sim.bodies.slice(1) as (typeof sim.bodies)[number][];
    sim.bodies = [
      sim.bodies[0]!,
      { ...p1!, x: 1000, y: 0, vx: 0, vy: 0 },
      { ...p2!, x: 1000.001, y: 0, vx: 0, vy: 0 },
      ...rest.map((p, i) => ({ ...p, x: 2000 + i * 10, y: 0, vx: 0, vy: 0 })),
    ];
    stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    const merged = sim.bodies.find((b) => Math.abs(b.x - 1000) < 1)!;
    const totalFraction = merged.composition.reduce((s, f) => s + f.massFraction, 0);
    expect(totalFraction).toBeCloseTo(1, 9);
    if (p1!.composition[0]!.material !== p2!.composition[0]!.material) {
      expect(merged.composition.length).toBe(2);
    } else {
      expect(merged.composition.length).toBe(1);
    }
  });

  it("after a real merge of two different materials, the lighter one is the real differentiated surface material, not necessarily the by-mass-dominant one", () => {
    const sim = createAccretionSimulation(11, MIN_ACCRETION_PARTICLES);
    const [p1, p2, ...rest] = sim.bodies.slice(1) as (typeof sim.bodies)[number][];
    // Force a real, known composition pairing so this test doesn't
    // depend on which materials this seed happened to assign: a tiny
    // trace of water ice merging into a much heavier iron-nickel body.
    const iron = { ...p1!, mass: p1!.mass * 20, composition: [{ material: "iron-nickel" as const, massFraction: 1 }] };
    const ice = { ...p2!, composition: [{ material: "water ice" as const, massFraction: 1 }] };
    sim.bodies = [
      sim.bodies[0]!,
      { ...iron, x: 1000, y: 0, vx: 0, vy: 0 },
      { ...ice, x: 1000.001, y: 0, vx: 0, vy: 0 },
      ...rest.map((p, i) => ({ ...p, x: 2000 + i * 10, y: 0, vx: 0, vy: 0 })),
    ];
    stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    const merged = sim.bodies.find((b) => Math.abs(b.x - 1000) < 1)!;
    expect(dominantMaterial(merged.composition)).toBe("iron-nickel"); // by mass, iron overwhelmingly dominates
    expect(surfaceMaterial(merged.composition)).toBe("water ice"); // but ice is the real, less-dense surface material
    const layers = materialLayers(merged.composition, merged.mass);
    expect(layers[0]!.material).toBe("iron-nickel"); // core
    expect(layers[layers.length - 1]!.material).toBe("water ice"); // surface
  });

  it("a real 'water meets lava' merge: a water-ice body falling onto an already-molten rocky body vaporizes (real surface label changes to water vapor) while the bulk rock stays merely molten, not also vaporized", () => {
    const sim = createAccretionSimulation(11, MIN_ACCRETION_PARTICLES);
    const [p1, p2, ...rest] = sim.bodies.slice(1) as (typeof sim.bodies)[number][];
    // The rocky body already carries real impact-heating history from
    // earlier in its life (a real, allowed state -- temperatureK is
    // just carried forward through every merge) above its own 1473K
    // melting point but far below its own 2950K boiling point. The ice
    // body is small and at ambient, so the mass-weighted baseline this
    // merge produces stays dominated by the already-molten rock, well
    // above water's 373K boiling point.
    const lava = { ...p1!, mass: p1!.mass * 20, temperatureK: 1600, composition: [{ material: "silicate rock" as const, massFraction: 1 }] };
    const ice = { ...p2!, temperatureK: AMBIENT_TEMPERATURE_K, composition: [{ material: "water ice" as const, massFraction: 1 }] };
    sim.bodies = [
      sim.bodies[0]!,
      { ...lava, x: 1000, y: 0, vx: 0.05, vy: 0 },
      { ...ice, x: 1000.001, y: 0, vx: -0.05, vy: 0 },
      ...rest.map((p, i) => ({ ...p, x: 2000 + i * 10, y: 0, vx: 0, vy: 0 })),
    ];
    stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    const merged = sim.bodies.find((b) => Math.abs(b.x - 1000) < 1)!;
    expect(sim.mergeLog.length).toBe(1);
    expect(merged.temperatureK).toBeGreaterThan(materialDef("water ice").boilingPointK!);
    expect(merged.temperatureK).toBeLessThan(materialDef("silicate rock").boilingPointK!);
    expect(dominantMaterial(merged.composition)).toBe("silicate rock");
    expect(surfaceMaterial(merged.composition)).toBe("water ice"); // less dense -> real surface material
    expect(materialLabel(merged.composition, merged.temperatureK)).toBe("silicate rock (molten (lava))"); // bulk: molten, not vaporized
    expect(surfaceLabel(merged.composition, merged.temperatureK)).toBe("water ice (water vapor (steam))"); // surface: genuinely vaporized
  });

  it("a real head-on merge raises temperature via genuine impact heating (not a fixed/ambient reset)", () => {
    const sim = createAccretionSimulation(11, MIN_ACCRETION_PARTICLES);
    const [p1, p2, ...rest] = sim.bodies.slice(1) as (typeof sim.bodies)[number][];
    // A small opposing velocity -- small enough that, even for the
    // densest/smallest-radius material pairing in this palette, the two
    // bodies are still well within contact distance after one real
    // integration step (dt=0.01), so the merge this test depends on
    // actually happens, while still being a real nonzero relative
    // velocity at impact (not the gravity-only, near-zero relative
    // velocity the other merge tests above use, which don't test
    // heating at all).
    sim.bodies = [
      sim.bodies[0]!,
      { ...p1!, x: 1000, y: 0, vx: 0.05, vy: 0 },
      { ...p2!, x: 1000.001, y: 0, vx: -0.05, vy: 0 },
      ...rest.map((p, i) => ({ ...p, x: 2000 + i * 10, y: 0, vx: 0, vy: 0 })),
    ];
    stepAccretionSimulation(sim, { chemistryMergeSteps: 50 });
    expect(sim.mergeLog.length).toBe(1); // confirms the merge this test depends on actually happened
    const merged = sim.bodies.find((b) => b.mass > p1!.mass + p2!.mass - 1e-9)!;
    expect(merged.temperatureK).toBeGreaterThan(AMBIENT_TEMPERATURE_K);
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
