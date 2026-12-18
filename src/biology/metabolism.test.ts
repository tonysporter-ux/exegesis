import { describe, expect, it } from "vitest";
import type { FieldChannelName, IndividuatedGlob } from "@core/types";
import type { LecaCandidateNiche } from "./leca";
import type { Organism } from "./sexual-reproduction";
import { computeDrive } from "./drives";
import {
  BIRTH_ENERGY_FRACTION,
  ENERGY_CAPACITY_PER_SIZE,
  EMPTY_POPULATION,
  hungerMultiplier,
  stepMetabolism,
  type MetabolismField,
  type Population,
} from "./metabolism";

const RESOLUTION = 20;

function blankChannels(): Record<FieldChannelName, Float64Array> {
  return {
    density: new Float64Array(RESOLUTION * RESOLUTION),
    energy: new Float64Array(RESOLUTION * RESOLUTION),
    cohesion: new Float64Array(RESOLUTION * RESOLUTION),
    volatility: new Float64Array(RESOLUTION * RESOLUTION),
  };
}

function glob(id: number, x: number, y: number, size: number): IndividuatedGlob {
  return { id, centroidX: x, centroidY: y, size, dominantChannel: "density", stability: 0.9 };
}

/** One size-4 organism at (10, 10), System A core (so its own
 * sustaining channels are density+energy, same as every senescence/
 * sustenance test elsewhere in this project). */
function soloFixture(energyValue: number): { field: MetabolismField; lecaCandidates: LecaCandidateNiche[]; organism: Organism } {
  const channels = blankChannels();
  channels.energy[10 * RESOLUTION + 10] = energyValue;
  channels.density[10 * RESOLUTION + 10] = 0.5;
  const globs = [glob(1, 10, 10, 4)];
  return {
    field: { resolution: RESOLUTION, globs, channels },
    lecaCandidates: [{ globId: 1, coreSystem: "A", shellSystem: "B" }],
    organism: { memberGlobIds: [1] },
  };
}

describe("stepMetabolism", () => {
  it("a newly-detected organism is born at half its own capacity, age 0, alive", () => {
    const { field, lecaCandidates, organism } = soloFixture(0.2);
    const population = stepMetabolism(EMPTY_POPULATION, [organism], field, lecaCandidates, 500, 500);
    expect(population.organisms).toHaveLength(1);
    const tracked = population.organisms[0]!;
    expect(tracked.alive).toBe(true);
    expect(tracked.age).toBe(0);
    expect(tracked.energyCapacity).toBeCloseTo(ENERGY_CAPACITY_PER_SIZE * 4);
    expect(tracked.energy).toBeCloseTo(ENERGY_CAPACITY_PER_SIZE * 4 * BIRTH_ENERGY_FRACTION);
  });

  it("abundant local energy genuinely depletes the live field and grows the reserve", () => {
    const { field, lecaCandidates, organism } = soloFixture(0.3);
    let population: Population = EMPTY_POPULATION;
    const before = field.channels.energy[10 * RESOLUTION + 10]!;
    for (let tick = 500; tick <= 2500; tick += 500) {
      population = stepMetabolism(population, [organism], field, lecaCandidates, tick, 500);
    }
    const after = field.channels.energy[10 * RESOLUTION + 10]!;
    expect(after).toBeLessThan(before);
    const tracked = population.organisms[0]!;
    expect(tracked.alive).toBe(true);
    expect(tracked.energy).toBeGreaterThan(tracked.energyCapacity * BIRTH_ENERGY_FRACTION);
  });

  it("zero local energy runs the reserve down from pure upkeep cost and eventually starves the organism, which is kept (not removed) once dead", () => {
    const { field, lecaCandidates, organism } = soloFixture(0);
    let population: Population = EMPTY_POPULATION;
    let starvedAtTick: number | undefined;
    for (let tick = 500; tick <= 500 * 60 && starvedAtTick === undefined; tick += 500) {
      population = stepMetabolism(population, [organism], field, lecaCandidates, tick, 500);
      if (!population.organisms[0]!.alive) starvedAtTick = tick;
    }
    expect(starvedAtTick).toBeDefined();
    const tracked = population.organisms[0]!;
    expect(tracked.alive).toBe(false);
    expect(tracked.causeOfDeath).toBe("starvation");
    expect(tracked.diedAtTick).toBe(starvedAtTick);
    expect(tracked.energy).toBe(0);

    // Stepping again after death: the dead organism is still present
    // (per this project's own "left visible" population-history
    // choice), not silently dropped.
    const after = stepMetabolism(population, [], field, lecaCandidates, 500 * 61, 500);
    expect(after.organisms).toHaveLength(1);
    expect(after.organisms[0]!.alive).toBe(false);
  });

  it("the same organism, re-detected at a new position with brand-new (re-enumerated) glob ids, is matched to its existing tracked id rather than spawning a duplicate", () => {
    const { field, lecaCandidates, organism } = soloFixture(0.2);
    const first = stepMetabolism(EMPTY_POPULATION, [organism], field, lecaCandidates, 500, 500);
    expect(first.organisms).toHaveLength(1);
    const trackedId = first.organisms[0]!.id;

    // Simulate the real re-individuation reality: a brand-new glob id
    // (99, not 1), a slightly moved position, but within the real
    // match threshold.
    const movedGlob = glob(99, 11, 10, 4);
    const movedField: MetabolismField = { ...field, globs: [movedGlob] };
    const movedOrganism: Organism = { memberGlobIds: [99] };
    const movedLeca: LecaCandidateNiche[] = [{ globId: 99, coreSystem: "A", shellSystem: "B" }];

    const second = stepMetabolism(first, [movedOrganism], movedField, movedLeca, 1000, 500);
    expect(second.organisms).toHaveLength(1);
    expect(second.organisms[0]!.id).toBe(trackedId);
    expect(second.organisms[0]!.memberGlobIds).toEqual([99]);
    expect(second.organisms[0]!.age).toBe(500);
  });

  it("an organism that goes undetected this window is left frozen (unchanged energy/age), not killed or aged", () => {
    const { field, lecaCandidates, organism } = soloFixture(0.2);
    const first = stepMetabolism(EMPTY_POPULATION, [organism], field, lecaCandidates, 500, 500);
    const beforeEnergy = first.organisms[0]!.energy;
    const beforeAge = first.organisms[0]!.age;

    const second = stepMetabolism(first, [], field, lecaCandidates, 1000, 500);
    expect(second.organisms).toHaveLength(1);
    expect(second.organisms[0]!.alive).toBe(true);
    expect(second.organisms[0]!.energy).toBe(beforeEnergy);
    expect(second.organisms[0]!.age).toBe(beforeAge);
  });

  it("senescence drains an organism's own sustaining channels over time, independent of starvation, even while well-fed", () => {
    const { field, lecaCandidates, organism } = soloFixture(0.3);
    const densityBefore = field.channels.density[10 * RESOLUTION + 10]!;
    let population: Population = EMPTY_POPULATION;
    // Run long enough (many windows) for age to accumulate a visible
    // senescence drain, while abundant local energy keeps it fed the
    // whole time (never starves).
    for (let tick = 500; tick <= 500 * 200; tick += 500) {
      population = stepMetabolism(population, [organism], field, lecaCandidates, tick, 500);
    }
    expect(population.organisms[0]!.alive).toBe(true);
    const densityAfter = field.channels.density[10 * RESOLUTION + 10]!;
    expect(densityAfter).toBeLessThan(densityBefore);
  });
});

describe("hungerMultiplier", () => {
  it("is 1x at full reserve and 2x at an empty reserve, linear between", () => {
    const base = { id: 1, memberGlobIds: [1], x: 0, y: 0, totalSize: 4, age: 0, alive: true } as const;
    expect(hungerMultiplier({ ...base, energy: 4, energyCapacity: 4 })).toBeCloseTo(1);
    expect(hungerMultiplier({ ...base, energy: 0, energyCapacity: 4 })).toBeCloseTo(2);
    expect(hungerMultiplier({ ...base, energy: 2, energyCapacity: 4 })).toBeCloseTo(1.5);
  });
});

describe("computeDrive's hungerMultiplier option", () => {
  it("scales the final net drive by exactly the given factor, and defaults to an unchanged 1x", () => {
    const globs: IndividuatedGlob[] = [glob(1, 10, 10, Math.PI), glob(2, 11, 10, Math.PI)];
    const lecaCandidates: LecaCandidateNiche[] = [
      { globId: 1, coreSystem: "A", shellSystem: "B" },
      { globId: 2, coreSystem: "A", shellSystem: "B" },
    ];
    const field = { resolution: RESOLUTION, globs };
    const organism: Organism = { memberGlobIds: [1, 2] };

    const baseline = computeDrive(organism, field, lecaCandidates);
    const hungry = computeDrive(organism, field, lecaCandidates, { hungerMultiplier: 1.7 });

    expect(hungry.dx).toBeCloseTo(baseline.dx * 1.7);
    expect(hungry.dy).toBeCloseTo(baseline.dy * 1.7);
    expect(hungry.magnitude).toBeCloseTo(baseline.magnitude * 1.7);
  });
});
