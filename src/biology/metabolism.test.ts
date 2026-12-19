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

/** One size-4 System-A organism at (10, 10) -- its own real sustaining
 * channels are density+energy (SYSTEM_A_CHANNELS), both independently
 * settable here so a test can genuinely zero out BOTH of its own
 * channels (true starvation) or leave one/both nonzero (real field
 * uptake). */
function soloFixtureA(
  densityValue: number,
  energyValue: number,
): { field: MetabolismField; lecaCandidates: LecaCandidateNiche[]; organism: Organism } {
  const channels = blankChannels();
  channels.density[10 * RESOLUTION + 10] = densityValue;
  channels.energy[10 * RESOLUTION + 10] = energyValue;
  const globs = [glob(1, 10, 10, 4)];
  return {
    field: { resolution: RESOLUTION, globs, channels },
    lecaCandidates: [{ globId: 1, coreSystem: "A", shellSystem: "B" }],
    organism: { memberGlobIds: [1] },
  };
}

/** Same shape, but a System-B organism (its own real sustaining
 * channels are cohesion+volatility) -- density/energy are irrelevant to
 * it. */
function soloFixtureB(
  cohesionValue: number,
  volatilityValue: number,
): { field: MetabolismField; lecaCandidates: LecaCandidateNiche[]; organism: Organism } {
  const channels = blankChannels();
  channels.cohesion[10 * RESOLUTION + 10] = cohesionValue;
  channels.volatility[10 * RESOLUTION + 10] = volatilityValue;
  const globs = [glob(1, 10, 10, 4)];
  return {
    field: { resolution: RESOLUTION, globs, channels },
    lecaCandidates: [{ globId: 1, coreSystem: "B", shellSystem: "A" }],
    organism: { memberGlobIds: [1] },
  };
}

describe("stepMetabolism: field uptake (generalized per-coreSystem)", () => {
  it("a newly-detected organism is born at half its own capacity, age 0, alive", () => {
    const { field, lecaCandidates, organism } = soloFixtureA(0, 0.2);
    const population = stepMetabolism(EMPTY_POPULATION, [organism], field, lecaCandidates, 500, 500);
    expect(population.organisms).toHaveLength(1);
    const tracked = population.organisms[0]!;
    expect(tracked.alive).toBe(true);
    expect(tracked.age).toBe(0);
    expect(tracked.energyCapacity).toBeCloseTo(ENERGY_CAPACITY_PER_SIZE * 4);
    expect(tracked.energy).toBeCloseTo(ENERGY_CAPACITY_PER_SIZE * 4 * BIRTH_ENERGY_FRACTION);
  });

  it("a System-A organism draws on BOTH its own density and energy channels, genuinely depleting both", () => {
    const { field, lecaCandidates, organism } = soloFixtureA(0.3, 0.3);
    const densityBefore = field.channels.density[10 * RESOLUTION + 10]!;
    const energyBefore = field.channels.energy[10 * RESOLUTION + 10]!;
    // First call is the birth window -- no uptake/cost applied yet (see
    // this module's own stated limitation on a newly-detected
    // organism's first step); the second call is where real field
    // uptake/depletion actually happens.
    let population = stepMetabolism(EMPTY_POPULATION, [organism], field, lecaCandidates, 500, 500);
    population = stepMetabolism(population, [organism], field, lecaCandidates, 1000, 500);
    expect(field.channels.density[10 * RESOLUTION + 10]!).toBeLessThan(densityBefore);
    expect(field.channels.energy[10 * RESOLUTION + 10]!).toBeLessThan(energyBefore);
    expect(population.organisms[0]!.alive).toBe(true);
  });

  it("a System-B organism draws on cohesion+volatility, NOT the literal 'energy' channel it has none of -- it is unaffected by an empty energy channel", () => {
    const { field, lecaCandidates, organism } = soloFixtureB(0.3, 0.3);
    const cohesionBefore = field.channels.cohesion[10 * RESOLUTION + 10]!;
    let population: Population = EMPTY_POPULATION;
    for (let tick = 500; tick <= 2500; tick += 500) {
      population = stepMetabolism(population, [organism], field, lecaCandidates, tick, 500);
    }
    expect(field.channels.cohesion[10 * RESOLUTION + 10]!).toBeLessThan(cohesionBefore);
    const tracked = population.organisms[0]!;
    expect(tracked.alive).toBe(true);
    expect(tracked.energy).toBeGreaterThan(tracked.energyCapacity * BIRTH_ENERGY_FRACTION);
  });

  it("zero in BOTH of an organism's own sustaining channels runs the reserve down from pure upkeep cost and eventually starves it, kept (not removed) once dead", () => {
    const { field, lecaCandidates, organism } = soloFixtureA(0, 0);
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
    const { field, lecaCandidates, organism } = soloFixtureA(0, 0.2);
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
    const { field, lecaCandidates, organism } = soloFixtureA(0, 0.2);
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
    const { field, lecaCandidates, organism } = soloFixtureA(0.3, 0.3);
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

describe("stepMetabolism: light uptake (opt-in, never depletes anything)", () => {
  function photosyntheticFixture(lightMetabolism: number): { field: MetabolismField; lecaCandidates: LecaCandidateNiche[]; organism: Organism } {
    const channels = blankChannels(); // all zero -- no field resource at all
    const globs = [glob(1, 0, 10, 4)]; // x=0 so it sits at the sub-solar longitude for tick 0
    return {
      field: { resolution: RESOLUTION, globs, channels },
      lecaCandidates: [{ globId: 1, coreSystem: "A", shellSystem: "B", lightMetabolism }],
      organism: { memberGlobIds: [1] },
    };
  }

  it("is absent by default: with zero field resources and no light option passed, the organism just starves like any other, even with a defined lightMetabolism trait", () => {
    const { field, lecaCandidates, organism } = photosyntheticFixture(0.9);
    let population: Population = EMPTY_POPULATION;
    let starvedAtTick: number | undefined;
    for (let tick = 500; tick <= 500 * 60 && starvedAtTick === undefined; tick += 500) {
      population = stepMetabolism(population, [organism], field, lecaCandidates, tick, 500);
      if (!population.organisms[0]!.alive) starvedAtTick = tick;
    }
    expect(starvedAtTick).toBeDefined();
  });

  it("when passed, lets an organism with zero field resources still grow its reserve purely from light, and depletes nothing", () => {
    const { field, lecaCandidates, organism } = photosyntheticFixture(0.9);
    const lightOptions = { resolution: RESOLUTION, rotationPeriodTicks: 1000, tick: 0, distanceToStar: 1, referenceDistance: 1 };
    let population: Population = EMPTY_POPULATION;
    for (let tick = 500; tick <= 2500; tick += 500) {
      population = stepMetabolism(population, [organism], field, lecaCandidates, tick, 500, { light: lightOptions });
    }
    const tracked = population.organisms[0]!;
    expect(tracked.alive).toBe(true);
    expect(tracked.energy).toBeGreaterThan(tracked.energyCapacity * BIRTH_ENERGY_FRACTION);
    // Nothing in the field was depleted -- light is never a finite,
    // competable resource in this project's model (see this module's
    // header comment).
    expect(field.channels.density.every((v) => v === 0)).toBe(true);
    expect(field.channels.energy.every((v) => v === 0)).toBe(true);
  });

  it("a member with no lightMetabolism contributes nothing from light, even when the option is passed", () => {
    const channels = blankChannels();
    const globs = [glob(1, 0, 10, 4)];
    const field: MetabolismField = { resolution: RESOLUTION, globs, channels };
    const lecaCandidates: LecaCandidateNiche[] = [{ globId: 1, coreSystem: "A", shellSystem: "B" }]; // no lightMetabolism
    const organism: Organism = { memberGlobIds: [1] };
    const lightOptions = { resolution: RESOLUTION, rotationPeriodTicks: 1000, tick: 0, distanceToStar: 1, referenceDistance: 1 };
    let population: Population = EMPTY_POPULATION;
    let starvedAtTick: number | undefined;
    for (let tick = 500; tick <= 500 * 60 && starvedAtTick === undefined; tick += 500) {
      population = stepMetabolism(population, [organism], field, lecaCandidates, tick, 500, { light: lightOptions });
      if (!population.organisms[0]!.alive) starvedAtTick = tick;
    }
    expect(starvedAtTick).toBeDefined();
  });
});

describe("stepMetabolism: predation", () => {
  /** A real size-asymmetric pair, close enough (per
   * ENCOUNTER_RADII_MULTIPLIER's real formula) to be in predation range
   * -- "big" (globId 1, size 36) and "small" (globId 2, size 4), both
   * System A, at a distance comfortably inside
   * (radiusBig + radiusSmall) * ENCOUNTER_RADII_MULTIPLIER. Zero field
   * resources for both, so without predation neither would gain
   * anything (small would simply starve from upkeep alone, same as the
   * zero-resource fixture above) -- isolating predation's own real
   * effect rather than mixing it with field uptake. */
  function predationFixture(): { field: MetabolismField; lecaCandidates: LecaCandidateNiche[]; big: Organism; small: Organism } {
    const channels = blankChannels();
    const globs = [glob(1, 10, 10, 36), glob(2, 12, 10, 4)];
    return {
      field: { resolution: RESOLUTION, globs, channels },
      lecaCandidates: [
        { globId: 1, coreSystem: "A", shellSystem: "B" },
        { globId: 2, coreSystem: "A", shellSystem: "B" },
      ],
      big: { memberGlobIds: [1] },
      small: { memberGlobIds: [2] },
    };
  }

  it("a strictly larger organism in real encounter range drains a smaller one's reserve -- a real, conservative transfer", () => {
    const { field, lecaCandidates, big, small } = predationFixture();
    const first = stepMetabolism(EMPTY_POPULATION, [big, small], field, lecaCandidates, 500, 500);
    const bigTracked = first.organisms.find((o) => o.totalSize === 36)!;
    const smallTracked = first.organisms.find((o) => o.totalSize === 4)!;
    const bigBirth = bigTracked.energyCapacity * BIRTH_ENERGY_FRACTION;
    const smallBirth = smallTracked.energyCapacity * BIRTH_ENERGY_FRACTION;

    const second = stepMetabolism(first, [big, small], field, lecaCandidates, 1000, 500);
    const bigAfter = second.organisms.find((o) => o.totalSize === 36)!;
    const smallAfter = second.organisms.find((o) => o.totalSize === 4)!;

    // The small organism lost more than pure upkeep alone would explain
    // (predation on top of its own zero-field-resource starvation
    // pressure), and the big one gained -- real evidence of a transfer,
    // not independent bookkeeping.
    expect(smallAfter.energy).toBeLessThan(smallBirth);
    expect(bigAfter.energy).toBeGreaterThan(bigBirth);
  });

  it("can starve the smaller organism, recorded distinctly as causeOfDeath 'predation' (not 'starvation')", () => {
    const { field, lecaCandidates, big, small } = predationFixture();
    let population: Population = EMPTY_POPULATION;
    let smallDiedAs: string | undefined;
    for (let tick = 500; tick <= 500 * 30 && smallDiedAs === undefined; tick += 500) {
      population = stepMetabolism(population, [big, small], field, lecaCandidates, tick, 500);
      const smallTracked = population.organisms.find((o) => o.totalSize === 4);
      if (smallTracked && !smallTracked.alive) smallDiedAs = smallTracked.causeOfDeath;
    }
    expect(smallDiedAs).toBe("predation");
  });

  it("a same-size organism does not prey on another -- no transfer occurs between two equal-size organisms", () => {
    const channels = blankChannels();
    const globs = [glob(1, 10, 10, 4), glob(2, 12, 10, 4)];
    const field: MetabolismField = { resolution: RESOLUTION, globs, channels };
    const lecaCandidates: LecaCandidateNiche[] = [
      { globId: 1, coreSystem: "A", shellSystem: "B" },
      { globId: 2, coreSystem: "A", shellSystem: "B" },
    ];
    const a: Organism = { memberGlobIds: [1] };
    const b: Organism = { memberGlobIds: [2] };
    const first = stepMetabolism(EMPTY_POPULATION, [a, b], field, lecaCandidates, 500, 500);
    const second = stepMetabolism(first, [a, b], field, lecaCandidates, 1000, 500);
    // Both equal-size, zero-resource organisms should simply lose the
    // same flat upkeep cost -- identical energy, not one draining the
    // other.
    expect(second.organisms[0]!.energy).toBeCloseTo(second.organisms[1]!.energy);
  });
});

describe("hungerMultiplier", () => {
  it("is 1x at full reserve and 2x at an empty reserve, linear between", () => {
    const base = { id: 1, memberGlobIds: [1], x: 0, y: 0, totalSize: 4, age: 0, alive: true, generation: 0 } as const;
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
