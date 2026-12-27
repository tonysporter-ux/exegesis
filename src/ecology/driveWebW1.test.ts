/**
 * PROVENANCE: verbatim port of `eco-drive-web-w1.test.ts` from the same
 * source workspace as the ecology-chain files it tests (see
 * `substrate.ts`/`geology.ts`/`plants.ts`/`animals.ts`/`functionalWeb.ts`
 * headers) -- `exegesis-unified`, branch `drive-web-w1`, commit `79f35e4`.
 *
 * This is the first real test verification of `substrate.ts` and
 * `geology.ts` in this project: neither has a dedicated standalone test
 * file upstream either -- their only coverage comes through this
 * integration suite (exercising `substrate.ts` directly; `geology.ts` is
 * exercised by the later w4/w5 genesis tests once `genesis.ts` is ported).
 *
 * Only change from source: imports from "./index" (this project's ecology
 * barrel, added in the same increment) instead of the source's "./index".
 */

import { describe, expect, it } from "vitest";
import {
  applyHerbivoryDamage,
  auditPlantWorldConservation,
  createPlantWorld,
  evaluateDriveWeb,
  stepPlantWorld,
  DEFAULT_PLANT_DRIVE_WEB,
  type PlantWorldState,
} from "./index";

function averageAllocations(world: PlantWorldState) {
  const living = world.plants.filter((p) => p.alive);
  let roots = 0;
  let leaves = 0;
  let stem = 0;
  let defense = 0;
  let seeds = 0;
  let defProt = 0;
  for (const p of living) {
    const tot =
      p.cumulativeAllocation.roots +
      p.cumulativeAllocation.leaves +
      p.cumulativeAllocation.stem +
      p.cumulativeAllocation.defense +
      p.cumulativeAllocation.seeds;
    if (tot <= 0) continue;
    roots += p.cumulativeAllocation.roots / tot;
    leaves += p.cumulativeAllocation.leaves / tot;
    stem += p.cumulativeAllocation.stem / tot;
    defense += p.cumulativeAllocation.defense / tot;
    seeds += p.cumulativeAllocation.seeds / tot;
    defProt += p.defenseProt;
  }
  const n = Math.max(1, living.length);
  return {
    count: living.length,
    rootsShare: roots / n,
    leavesShare: leaves / n,
    stemShare: stem / n,
    defenseShare: defense / n,
    seedsShare: seeds / n,
    meanDefProt: defProt / n,
  };
}

describe("Coupled Drive-Web Engine (Phase W1)", () => {
  it("prioritizes acute deficits nonlinearly and suppresses coupled lower-priority axes", () => {
    const acuteDrought = evaluateDriveWeb(DEFAULT_PLANT_DRIVE_WEB, {
      P1_LIGHT: 0.7,
      P2_HYDRATION: 0.08,
      P3_MINERAL: 0.7,
      P4_DEFENSE: 0.95,
      P5_REPRODUCTION: 0.3,
    });
    expect(acuteDrought.dominant).toBe("P2_HYDRATION");
    expect(acuteDrought.regimes.P2_HYDRATION).toBe("acute");
    expect(acuteDrought.shares.P2_HYDRATION).toBeGreaterThan(0.7);
    // Negative coupling from acute drought suppresses reproduction cleanly to ~0
    expect(acuteDrought.urgencies.P5_REPRODUCTION).toBe(0);

    const surplus = evaluateDriveWeb(DEFAULT_PLANT_DRIVE_WEB, {
      P1_LIGHT: 0.9,
      P2_HYDRATION: 0.92,
      P3_MINERAL: 0.9,
      P4_DEFENSE: 0.98,
      P5_REPRODUCTION: 0.25,
    });
    expect(surplus.regimes.P2_HYDRATION).toBe("surplus");
    expect(surplus.dominant).toBe("P5_REPRODUCTION");
    expect(surplus.shares.P5_REPRODUCTION).toBeGreaterThan(0.45);
  });
});

describe("Conserved 6-Pool Substrate & 5-Drive Plant World (Calibration Test T1)", () => {
  it("conserves C, N, P, H2O, O2-redox, and total Energy ledger to < 1e-9 across a full seasonal orbit", () => {
    const world = createPlantWorld({
      substrate: { width: 4, height: 4, seed: 101, orbitalPeriodTicks: 120, rotationPeriodTicks: 12 },
      initialPlantsPerCell: 2,
      allowGermination: true,
    });

    for (let t = 0; t < 160; t++) {
      if (t === 40) applyHerbivoryDamage(world, 1, 0.3);
      stepPlantWorld(world);
    }

    const audit = auditPlantWorldConservation(world, 1e-9);
    expect(audit.passed).toBe(true);
    expect(audit.maxAbsDrift).toBeLessThan(1e-9);
    expect(world.substrate.ledger.cumulativeSolarFixed).toBeGreaterThan(0);
    expect(world.substrate.ledger.cumulativeHeatDissipated).toBeGreaterThan(0);
  });

  it("T1a — Canopy shading: doubling initial plant density lowers light per plant and shifts allocation toward stem height", () => {
    const sparse = createPlantWorld({
      substrate: { width: 4, height: 4, seed: 202, heterogeneity: 0.05 },
      initialPlantsPerCell: 1,
      allowGermination: false,
    });
    const crowded = createPlantWorld({
      substrate: { width: 4, height: 4, seed: 202, heterogeneity: 0.05 },
      initialPlantsPerCell: 3,
      allowGermination: false,
    });

    for (let t = 0; t < 80; t++) {
      stepPlantWorld(sparse);
      stepPlantWorld(crowded);
    }

    const sparseAlloc = averageAllocations(sparse);
    const crowdedAlloc = averageAllocations(crowded);
    const sparseLight =
      sparse.plants.reduce((s, p) => s + p.lastLight, 0) / sparse.plants.length;
    const crowdedLight =
      crowded.plants.reduce((s, p) => s + p.lastLight, 0) / crowded.plants.length;

    expect(crowdedLight).toBeLessThan(sparseLight);
    expect(crowdedAlloc.stemShare).toBeGreaterThan(sparseAlloc.stemShare);
    expect(auditPlantWorldConservation(sparse).passed).toBe(true);
    expect(auditPlantWorldConservation(crowded).passed).toBe(true);
  });

  it("T1b — Soil N/P depletion: cutting soil N and P by 50% shifts allocation toward roots and reduces N-rich alkaloid defense", () => {
    const rich = createPlantWorld({
      substrate: { width: 4, height: 4, seed: 303, initialN: 4.0, initialP: 1.6, heterogeneity: 0.05 },
      initialPlantsPerCell: 1,
      allowGermination: false,
    });
    const poor = createPlantWorld({
      substrate: { width: 4, height: 4, seed: 303, initialN: 0.35, initialP: 0.12, heterogeneity: 0.05 },
      initialPlantsPerCell: 1,
      allowGermination: false,
    });

    for (let t = 0; t < 90; t++) {
      if (t % 20 === 10) {
        for (const p of rich.plants) applyHerbivoryDamage(rich, p.id, 0.15);
        for (const p of poor.plants) applyHerbivoryDamage(poor, p.id, 0.15);
      }
      stepPlantWorld(rich);
      stepPlantWorld(poor);
    }

    const richAlloc = averageAllocations(rich);
    const poorAlloc = averageAllocations(poor);

    expect(poorAlloc.rootsShare).toBeGreaterThan(richAlloc.rootsShare);
    expect(poorAlloc.meanDefProt).toBeLessThan(richAlloc.meanDefProt);
    expect(auditPlantWorldConservation(poor).passed).toBe(true);
  });

  it("T1c — Drought response: low soil H2O closes stomata and suppresses seed allocation", () => {
    const wet = createPlantWorld({
      substrate: { width: 4, height: 4, seed: 404, initialH2oSoil: 12.0, heterogeneity: 0.05 },
      initialPlantsPerCell: 1,
      allowGermination: false,
    });
    const dry = createPlantWorld({
      substrate: { width: 4, height: 4, seed: 404, initialH2oSoil: 0.3, initialH2oVapor: 0.05, heterogeneity: 0.05 },
      initialPlantsPerCell: 1,
      allowGermination: false,
    });

    for (let t = 0; t < 60; t++) {
      stepPlantWorld(wet);
      stepPlantWorld(dry);
    }

    const wetStomata = wet.plants.reduce((s, p) => s + p.lastStomatalOpen, 0) / wet.plants.length;
    const dryStomata = dry.plants.reduce((s, p) => s + p.lastStomatalOpen, 0) / dry.plants.length;
    const wetAlloc = averageAllocations(wet);
    const dryAlloc = averageAllocations(dry);

    expect(dryStomata).toBeLessThan(wetStomata);
    expect(dryAlloc.seedsShare).toBeLessThan(wetAlloc.seedsShare);
    expect(auditPlantWorldConservation(dry).passed).toBe(true);
  });

  it("T1d — Herbivory cue activates P4_DEFENSE allocation and lowers reproduction share", () => {
    const calm = createPlantWorld({
      substrate: { width: 4, height: 4, seed: 505, heterogeneity: 0.05 },
      initialPlantsPerCell: 1,
      allowGermination: false,
    });
    const grazed = createPlantWorld({
      substrate: { width: 4, height: 4, seed: 505, heterogeneity: 0.05 },
      initialPlantsPerCell: 1,
      allowGermination: false,
    });

    for (let t = 0; t < 70; t++) {
      if (t % 12 === 5) {
        for (const p of grazed.plants) applyHerbivoryDamage(grazed, p.id, 0.22);
      }
      stepPlantWorld(calm);
      stepPlantWorld(grazed);
    }

    const calmAlloc = averageAllocations(calm);
    const grazedAlloc = averageAllocations(grazed);

    expect(grazedAlloc.defenseShare).toBeGreaterThan(calmAlloc.defenseShare);
    expect(grazedAlloc.seedsShare).toBeLessThan(calmAlloc.seedsShare);
    expect(auditPlantWorldConservation(grazed).passed).toBe(true);
  });

  it("is strictly deterministic bit-for-bit across independent runs with the same seed", () => {
    const a = createPlantWorld({ substrate: { width: 4, height: 4, seed: 777 }, initialPlantsPerCell: 2 });
    const b = createPlantWorld({ substrate: { width: 4, height: 4, seed: 777 }, initialPlantsPerCell: 2 });

    for (let t = 0; t < 50; t++) {
      stepPlantWorld(a);
      stepPlantWorld(b);
    }

    expect(Array.from(a.substrate.co2)).toEqual(Array.from(b.substrate.co2));
    expect(Array.from(a.substrate.n)).toEqual(Array.from(b.substrate.n));
    expect(a.plants.length).toBe(b.plants.length);
    expect(a.plants.map((p) => p.seedLipid)).toEqual(b.plants.map((p) => p.seedLipid));
    expect(a.substrate.ledger.cumulativeSolarFixed).toBe(b.substrate.ledger.cumulativeSolarFixed);
  });
});
