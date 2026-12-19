import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import type { FieldChannelName, IndividuatedGlob } from "@core/types";
import type { LecaCandidateNiche } from "./leca";
import type { Population, TrackedOrganism } from "./metabolism";
import {
  COMPATIBILITY_ALLELE_SPACE_SIZE,
  EMPTY_LINEAGE_STATE,
  PENDING_SEED_LIFETIME_TICKS,
  REPRODUCTION_COST_FRACTION,
  REPRODUCTION_SURPLUS_FRACTION,
  stepLineage,
  type LineageField,
} from "./lineage";

const RESOLUTION = 40;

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

/**
 * Two real, separate multicellular System-A organisms, each two niches
 * (so each qualifies as "multicellular" per sexual-reproduction.ts's
 * own >= 2 member requirement), far enough apart that they are NOT one
 * organism (their closest-niche distance, 8, exceeds the intra-organism
 * PROXIMITY_RADII_MULTIPLIER threshold, ~6.77 for size-4 niches) but
 * close enough to be a real encounter (within the looser
 * ENCOUNTER_RADII_MULTIPLIER threshold, ~13.5) -- the same real
 * arrangement findSexualReproductionCandidates itself is built to
 * detect, not a synthetic shortcut.
 */
function twoOrganismFixture(): {
  field: LineageField;
  lecaCandidates: LecaCandidateNiche[];
  parentA: TrackedOrganism;
  parentB: TrackedOrganism;
} {
  const globs = [glob(1, 10, 10, 4), glob(2, 14, 10, 4), glob(3, 22, 10, 4), glob(4, 26, 10, 4)];
  const lecaCandidates: LecaCandidateNiche[] = globs.map((g) => ({ globId: g.id, coreSystem: "A", shellSystem: "B" }));
  const field: LineageField = { resolution: RESOLUTION, globs, channels: blankChannels() };

  const capacity = 16; // ENERGY_CAPACITY_PER_SIZE(2) * totalSize(8)
  const parentA: TrackedOrganism = {
    id: 1,
    memberGlobIds: [1, 2],
    x: 12,
    y: 10,
    totalSize: 8,
    energy: capacity * 0.85,
    energyCapacity: capacity,
    age: 1000,
    alive: true,
    generation: 0,
  };
  const parentB: TrackedOrganism = {
    id: 2,
    memberGlobIds: [3, 4],
    x: 24,
    y: 10,
    totalSize: 8,
    energy: capacity * 0.85,
    energyCapacity: capacity,
    age: 1000,
    alive: true,
    generation: 0,
  };
  return { field, lecaCandidates, parentA, parentB };
}

describe("stepLineage: finding and seeding a reproduction event", () => {
  it("two distinct, surplus-energy organisms in encounter range pay a real cost and plant a real field seed", () => {
    const { field, lecaCandidates, parentA, parentB } = twoOrganismFixture();
    const population: Population = { organisms: [parentA, parentB], nextId: 3 };

    const result = stepLineage(population, EMPTY_LINEAGE_STATE, field, lecaCandidates, 1000, createRng(1));

    const updatedA = result.population.organisms.find((o) => o.id === 1)!;
    const updatedB = result.population.organisms.find((o) => o.id === 2)!;
    expect(updatedA.energy).toBeCloseTo(parentA.energy - REPRODUCTION_COST_FRACTION * parentA.energyCapacity);
    expect(updatedB.energy).toBeCloseTo(parentB.energy - REPRODUCTION_COST_FRACTION * parentB.energyCapacity);

    expect(result.lineage.pendingSeeds).toHaveLength(1);
    const seed = result.lineage.pendingSeeds[0]!;
    expect(seed.parentIds).toEqual([1, 2]);

    // A real perturbation was genuinely injected into the live field
    // near the seed -- not merely recorded as a pending intent.
    const totalDensity = field.channels.density.reduce((s, v) => s + v, 0);
    expect(totalDensity).toBeGreaterThan(0);
  });

  it("does not fire when an organism is below the surplus threshold, even in encounter range", () => {
    const { field, lecaCandidates, parentA, parentB } = twoOrganismFixture();
    const starvedA: TrackedOrganism = { ...parentA, energy: parentA.energyCapacity * (REPRODUCTION_SURPLUS_FRACTION - 0.1) };
    const population: Population = { organisms: [starvedA, parentB], nextId: 3 };

    const result = stepLineage(population, EMPTY_LINEAGE_STATE, field, lecaCandidates, 1000, createRng(1));

    expect(result.lineage.pendingSeeds).toHaveLength(0);
    expect(result.population.organisms.find((o) => o.id === 1)!.energy).toBeCloseTo(starvedA.energy);
  });

  it("excludes a frozen (not live this window) tracked organism, even with real surplus energy", () => {
    const { field, lecaCandidates, parentA, parentB } = twoOrganismFixture();
    // Stale member glob ids from some earlier, unrelated window -- does
    // not correspond to any of this window's real Organism groupings.
    const frozenA: TrackedOrganism = { ...parentA, memberGlobIds: [97, 98] };
    const population: Population = { organisms: [frozenA, parentB], nextId: 3 };

    const result = stepLineage(population, EMPTY_LINEAGE_STATE, field, lecaCandidates, 1000, createRng(1));

    expect(result.lineage.pendingSeeds).toHaveLength(0);
  });
});

describe("stepLineage: real, persisted compatibilityAllele/lightMetabolism", () => {
  it("assigns both root organisms a real compatibilityAllele + lightMetabolism, even with no reproduction event", () => {
    const { field, lecaCandidates, parentA, parentB } = twoOrganismFixture();
    const starvedPopulation: Population = {
      organisms: [{ ...parentA, energy: 0 }, { ...parentB, energy: 0 }], // below surplus -- no event fires
      nextId: 3,
    };

    const result = stepLineage(starvedPopulation, EMPTY_LINEAGE_STATE, field, lecaCandidates, 1000, createRng(1));

    for (const id of [1, 2]) {
      const organism = result.population.organisms.find((o) => o.id === id)!;
      expect(organism.compatibilityAllele).toBeDefined();
      expect(organism.compatibilityAllele).toBeGreaterThanOrEqual(0);
      expect(organism.compatibilityAllele).toBeLessThan(COMPATIBILITY_ALLELE_SPACE_SIZE);
      expect(organism.lightMetabolism).toBeDefined();
      expect(organism.lightMetabolism).toBeGreaterThanOrEqual(0);
      expect(organism.lightMetabolism).toBeLessThan(1);
    }
  });

  it("a root's assigned values are stable across windows -- never silently reassigned once set", () => {
    const { field, lecaCandidates, parentA, parentB } = twoOrganismFixture();
    const starvedPopulation: Population = {
      organisms: [{ ...parentA, energy: 0 }, { ...parentB, energy: 0 }],
      nextId: 3,
    };

    const first = stepLineage(starvedPopulation, EMPTY_LINEAGE_STATE, field, lecaCandidates, 1000, createRng(1));
    const second = stepLineage(first.population, first.lineage, field, lecaCandidates, 1001, createRng(1));

    const firstA = first.population.organisms.find((o) => o.id === 1)!;
    const secondA = second.population.organisms.find((o) => o.id === 1)!;
    expect(secondA.compatibilityAllele).toBe(firstA.compatibilityAllele);
    expect(secondA.lightMetabolism).toBe(firstA.lightMetabolism);
  });

  it("a real reproduction event's PendingSeed carries a real, valid inherited compatibilityAllele + lightMetabolism", () => {
    const { field, lecaCandidates, parentA, parentB } = twoOrganismFixture();
    const population: Population = { organisms: [parentA, parentB], nextId: 3 };

    const result = stepLineage(population, EMPTY_LINEAGE_STATE, field, lecaCandidates, 1000, createRng(1));

    expect(result.lineage.pendingSeeds).toHaveLength(1);
    const seed = result.lineage.pendingSeeds[0]!;
    expect(seed.compatibilityAllele).toBeDefined();
    expect(seed.compatibilityAllele).toBeGreaterThanOrEqual(0);
    expect(seed.compatibilityAllele).toBeLessThan(COMPATIBILITY_ALLELE_SPACE_SIZE);
    expect(seed.lightMetabolism).toBeDefined();
    expect(seed.lightMetabolism).toBeGreaterThanOrEqual(0);
    expect(seed.lightMetabolism).toBeLessThanOrEqual(1);
  });

  it("a claimed offspring inherits the seed's real compatibilityAllele + lightMetabolism, not a fresh root-style hash", () => {
    const { field, lecaCandidates, parentA, parentB } = twoOrganismFixture();
    const population: Population = { organisms: [parentA, parentB], nextId: 3 };
    const planted = stepLineage(population, EMPTY_LINEAGE_STATE, field, lecaCandidates, 1000, createRng(1));
    const seed = planted.lineage.pendingSeeds[0]!;
    expect(seed.compatibilityAllele).toBeDefined();

    const fresh: TrackedOrganism = {
      id: 3,
      memberGlobIds: [5],
      x: seed.x,
      y: seed.y,
      totalSize: 4,
      energy: 4,
      energyCapacity: 8,
      age: 0,
      alive: true,
      generation: 0,
    };
    const nextPopulation: Population = { organisms: [...planted.population.organisms, fresh], nextId: 4 };

    const result = stepLineage(nextPopulation, planted.lineage, field, lecaCandidates, 1500, createRng(2));

    const claimed = result.population.organisms.find((o) => o.id === 3)!;
    expect(claimed.compatibilityAllele).toBe(seed.compatibilityAllele);
    expect(claimed.lightMetabolism).toBe(seed.lightMetabolism);
  });
});

describe("stepLineage: claiming a pending seed into real ancestry", () => {
  it("a freshly-detected organism near a pending seed is retroactively given parentIds and generation 1", () => {
    const { field, lecaCandidates, parentA, parentB } = twoOrganismFixture();
    const population: Population = { organisms: [parentA, parentB], nextId: 3 };
    const planted = stepLineage(population, EMPTY_LINEAGE_STATE, field, lecaCandidates, 1000, createRng(1));
    const seed = planted.lineage.pendingSeeds[0]!;

    // Next window: both parents now below surplus (just paid their
    // cost) so no second event fires, isolating the claim behavior.
    // A brand-new organism (age 0, no parentIds) appears right at the
    // seed's own location.
    const fresh: TrackedOrganism = {
      id: 3,
      memberGlobIds: [5],
      x: seed.x,
      y: seed.y,
      totalSize: 4,
      energy: 4,
      energyCapacity: 8,
      age: 0,
      alive: true,
      generation: 0,
    };
    const nextPopulation: Population = { organisms: [...planted.population.organisms, fresh], nextId: 4 };

    const result = stepLineage(nextPopulation, planted.lineage, field, lecaCandidates, 1500, createRng(2));

    const claimed = result.population.organisms.find((o) => o.id === 3)!;
    expect(claimed.parentIds).toEqual(seed.parentIds);
    expect(claimed.generation).toBe(1);
    // The seed was consumed, not left to linger.
    expect(result.lineage.pendingSeeds.find((s) => s.id === seed.id)).toBeUndefined();
  });

  it("a pending seed past its own lifetime, never realized, is simply dropped", () => {
    const { field, lecaCandidates, parentA, parentB } = twoOrganismFixture();
    const population: Population = { organisms: [parentA, parentB], nextId: 3 };
    const planted = stepLineage(population, EMPTY_LINEAGE_STATE, field, lecaCandidates, 1000, createRng(1));
    expect(planted.lineage.pendingSeeds).toHaveLength(1);

    // Far later, with both parents still below surplus (no new event)
    // and nothing fresh to claim the old seed.
    const starvedPopulation: Population = {
      organisms: planted.population.organisms.map((o) => ({ ...o, energy: 0 })),
      nextId: 3,
    };
    const result = stepLineage(
      starvedPopulation,
      planted.lineage,
      field,
      lecaCandidates,
      1000 + PENDING_SEED_LIFETIME_TICKS + 1,
      createRng(3),
    );

    expect(result.lineage.pendingSeeds).toHaveLength(0);
  });
});
