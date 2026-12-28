/**
 * PROVENANCE: verbatim port of `we-drive-web-w4.test.ts` (same source
 * workspace/branch as `src/world/genesis.ts` -- see that file's header).
 * One import-path fix: `@ecology/drive-web/index` -> `@ecology/index`.
 * No logic/assertion change.
 */
import { describe, expect, it } from "vitest";
import { isLandCell, PRODUCER_GUILDS } from "@ecology/index";
import {
  advanceToEpoch,
  auditGenesisConservation,
  createBarrenGenesisWorld,
  deriveHominidCountFromBiomass,
  isHominidAnimal,
  stepGenesis,
  evaluateEpochGate,
  triggerGeologicEvent,
} from "./genesis";

describe("Phase W4 — Geologic Genesis -> Succession -> Human World-Building (30x30)", () => {
  it("starts strictly barren: zero DOM, zero flora, zero wildlife, zero humans, minerals locked in bedrock", () => {
    const gen = createBarrenGenesisWorld({ width: 30, height: 30, seed: 404 });
    const sub = gen.world.substrate;

    expect(gen.epoch).toBe("E0_TECTONICS");
    expect(gen.world.animalWorld.plantWorld.plants.length).toBe(0);
    expect(gen.world.animalWorld.animals.length).toBe(0);
    expect(gen.world.npcs.length).toBe(0);

    let sumDom = 0;
    let sumSed = 0;
    let sumCrustN = 0;
    let sumSoilN = 0;
    for (let i = 0; i < sub.size; i++) {
      sumDom += sub.domCarb[i]! + sub.domProt[i]! + sub.domLipid[i]!;
      sumSed += gen.geology.sediment[i]!;
      sumCrustN += gen.geology.crustMineralN[i]!;
      sumSoilN += sub.n[i]!;
    }
    expect(sumDom).toBe(0);
    expect(sumSed).toBe(0);
    expect(sumCrustN).toBeGreaterThan(sumSoilN * 20);
    expect(auditGenesisConservation(gen).passed).toBe(true);
  });

  it("uplifts mountain ranges & basins in E0, carves rivers/sediment/weathering in E1, and conserves rock + 6 pools < 1e-9", () => {
    const gen = createBarrenGenesisWorld({ width: 30, height: 30, seed: 707 });
    const sub = gen.world.substrate;

    const elevRange = () => {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < sub.size; i++) {
        const e = gen.geology.elevation[i]!;
        if (e < lo) lo = e;
        if (e > hi) hi = e;
      }
      return { lo, hi, span: hi - lo };
    };

    const flat = elevRange();
    expect(flat.span).toBeGreaterThan(0.3); // IAS reaction-diffusion seeds terraced relief from t=0

    // Run E0 tectonics -> E1 start
    advanceToEpoch(gen, "E1_HYDROLOGY");
    const afterTectonics = elevRange();
    expect(afterTectonics.span).toBeGreaterThan(0.35);
    expect(auditGenesisConservation(gen).passed).toBe(true);

    // Verify elevation lapse rate cools mountain peaks below lowland basins
    let highTempSum = 0;
    let highCount = 0;
    let lowTempSum = 0;
    let lowCount = 0;
    for (let i = 0; i < sub.size; i++) {
      if (gen.geology.elevation[i]! > afterTectonics.hi - 0.15) {
        highTempSum += sub.temperatureC[i]!;
        highCount++;
      }
      if (gen.geology.elevation[i]! < afterTectonics.lo + 0.15) {
        lowTempSum += sub.temperatureC[i]!;
        lowCount++;
      }
    }
    expect(highTempSum / Math.max(1, highCount)).toBeLessThan(lowTempSum / Math.max(1, lowCount) - 3);

    // Run E1 hydrology & weathering -> E2 start (before plants step)
    const soilNBefore = sub.n.reduce((a, b) => a + b, 0);
    advanceToEpoch(gen, "E2_FLORA");
    const soilNAfter = sub.n.reduce((a, b) => a + b, 0);
    const totalSediment = gen.geology.sediment.reduce((a, b) => a + b, 0);
    const maxFlux = gen.geology.waterFlux.reduce((m, v) => (v > m ? v : m), 0);

    expect(totalSediment).toBeGreaterThan(5);
    expect(soilNAfter).toBeGreaterThan(soilNBefore * 1.5);
    expect(maxFlux).toBeGreaterThan(0.5);
    expect(gen.world.animalWorld.plantWorld.plants.length).toBeGreaterThan(50);

    const audit = auditGenesisConservation(gen);
    expect(audit.passed).toBe(true);
    expect(audit.maxAbsDrift).toBeLessThan(1e-9);
  });

  it("progresses E0 -> E4 on 30x30 with organic soil genesis, wildlife, human arrival, <1e-9 conservation, and bit-for-bit determinism", () => {
    const t0 = performance.now();
    const g1 = createBarrenGenesisWorld({ width: 30, height: 30, seed: 404 });
    advanceToEpoch(g1, "E4_HUMANITY");
    stepGenesis(g1, 20, true);
    const elapsedMs = performance.now() - t0;

    // Must complete fast enough for interactive browser genesis.
    // Budget raised 2500ms -> 4000ms after real measurement (see
    // ARCHITECTURE.md): identical code on CI measured anywhere from
    // under 2500ms to ~3065ms across separate runs of the SAME commit
    // (confirmed via a same-commit CI re-run that passed after one that
    // failed), so 2500ms was sitting inside CI's own run-to-run noise
    // band, not a real regression threshold. 4000ms keeps slack above
    // that observed noise band while still catching a genuine blowup.
    expect(elapsedMs).toBeLessThan(4000);

    const sub = g1.world.substrate;
    const totalDom = sub.domCarb.reduce((a, b) => a + b, 0) + sub.domProt.reduce((a, b) => a + b, 0);
    expect(totalDom).toBeGreaterThan(1.0); // Pioneer flora built real organic topsoil from 0!
    expect(g1.world.animalWorld.plantWorld.plants.filter((p) => p.alive).length).toBeGreaterThan(100);
    expect(g1.world.animalWorld.animals.filter((a) => a.alive).length).toBeGreaterThan(20);
    // Founding band size is no longer a fixed 8 (= config.profiles.length):
    // it now derives from the real hominid survivor count at the E3B->E4
    // transition (see colonizeHumans), floored at 2 so a single real
    // survivor still founds a minimally viable two-person band. The real
    // derivation (band size == survivor count, with that floor, and
    // exact fallback to profiles.length on extinction) is covered
    // directly by the "Epoch 4 — founding band genuinely continues real
    // surviving hominids" tests below; this just asserts the floor holds.
    expect(g1.world.npcs.filter((h) => h.alive).length).toBeGreaterThanOrEqual(2);

    // Founding cell must be habitable land (not deep submerged lake)
    expect(sub.h2oSoil[g1.foundingCell]!).toBeLessThan(15.0);

    const audit = auditGenesisConservation(g1);
    expect(audit.passed).toBe(true);
    expect(audit.maxAbsDrift).toBeLessThan(1e-9);

    // Bit-for-bit determinism across identical seed
    const g2 = createBarrenGenesisWorld({ width: 30, height: 30, seed: 404 });
    advanceToEpoch(g2, "E4_HUMANITY");
    stepGenesis(g2, 20, true);

    expect(g2.foundingCell).toBe(g1.foundingCell);
    expect(Array.from(g2.geology.elevation)).toEqual(Array.from(g1.geology.elevation));
    expect(g2.world.npcs.map((h) => ({ cell: h.cellIdx, action: h.lastAction, log: h.actionLog }))).toEqual(
      g1.world.npcs.map((h) => ({ cell: h.cellIdx, action: h.lastAction, log: h.actionLog })),
    );
  });

  it("keeps elevation dynamically evolving in E4 via ongoing tectonics, landslides & on-demand pulses while staying <1e-9 conserved", () => {
    const gen = createBarrenGenesisWorld({ width: 20, height: 20, seed: 808 });
    advanceToEpoch(gen, "E4_HUMANITY");

    const snapBefore = Float64Array.from(gen.geology.elevation);
    const cumBefore = gen.geology.cumulativeElevationChange;

    // Step 40 ticks in E4 — living geology must actively reshape elevation
    stepGenesis(gen, 40, true);

    let maxCellChange = 0;
    for (let i = 0; i < snapBefore.length; i++) {
      const d = Math.abs(gen.geology.elevation[i]! - snapBefore[i]!);
      if (d > maxCellChange) maxCellChange = d;
    }
    expect(maxCellChange).toBeGreaterThan(0.01);
    expect(gen.geology.cumulativeElevationChange).toBeGreaterThan(cumBefore + 1.0);
    expect(auditGenesisConservation(gen).passed).toBe(true);

    // On-demand tectonic uplift, subsidence, and erosion surge pulses remain strictly conserved
    const beforePulse = Float64Array.from(gen.geology.elevation);
    triggerGeologicEvent(gen.geology, gen.world.substrate, "uplift");
    let maxPulseDelta = 0;
    for (let i = 0; i < beforePulse.length; i++) {
      maxPulseDelta = Math.max(maxPulseDelta, Math.abs(gen.geology.elevation[i]! - beforePulse[i]!));
    }
    expect(maxPulseDelta).toBeGreaterThan(0.04);
    expect(auditGenesisConservation(gen).passed).toBe(true);

    triggerGeologicEvent(gen.geology, gen.world.substrate, "erosion_surge");
    expect(auditGenesisConservation(gen).passed).toBe(true);

    triggerGeologicEvent(gen.geology, gen.world.substrate, "subsidence");
    const finalAudit = auditGenesisConservation(gen);
    expect(finalAudit.passed).toBe(true);
    expect(finalAudit.maxAbsDrift).toBeLessThan(1e-9);
  });
});

describe("Physical habitability rule", () => {
  it("never places or moves animals or people onto open water", () => {
    const gen = createBarrenGenesisWorld({ width: 30, height: 30, seed: 404 });
    advanceToEpoch(gen, "E4_HUMANITY");
    const sub = gen.world.substrate;
    for (let t = 0; t < 60; t++) {
      stepGenesis(gen);
      for (const a of gen.world.animalWorld.animals) if (a.alive) expect(isLandCell(sub, a.cellIdx)).toBe(true);
      for (const n of gen.world.npcs) if (n.alive) expect(isLandCell(sub, n.cellIdx)).toBe(true);
    }
  });
});

describe("Epoch 1B — microbial mats precede flora", () => {
  it("settles only on damp land, conserves everything, and leaves humus before plants arrive", () => {
    const gen = createBarrenGenesisWorld({ width: 30, height: 30, seed: 404 });
    advanceToEpoch(gen, "E1B_MICROBIAL");
    expect(gen.epoch).toBe("E1B_MICROBIAL");
    const sub = gen.world.substrate;
    const mats = gen.world.animalWorld.plantWorld.plants;
    expect(mats.length).toBeGreaterThan(0);
    for (const m of mats) expect(isLandCell(sub, m.cellIdx)).toBe(true);
    stepGenesis(gen, gen.config.microbialSteps);
    expect(gen.epoch).toBe("E2_FLORA");
    expect(auditGenesisConservation(gen).passed).toBe(true);
  });

  it("tags every microbial mat and pioneer-flora plant with a real producer guild backed by nonzero functional-web biomass, not a fabricated or uniform one", () => {
    const gen = createBarrenGenesisWorld({ width: 30, height: 30, seed: 404 });
    advanceToEpoch(gen, "E1B_MICROBIAL");
    const mats = gen.world.animalWorld.plantWorld.plants;
    expect(mats.length).toBeGreaterThan(0);
    for (const m of mats) {
      expect(m.originGuild).toBeDefined();
      expect(["chemo", "photoMat", "nFixer"]).toContain(m.originGuild);
    }
    // Snapshot ids now -- `mats` is a live reference to the same mutable
    // array `colonizePioneerFlora` pushes into below, not a copy.
    const matIds = new Set(mats.map((m) => m.id));

    stepGenesis(gen, gen.config.microbialSteps); // -> E2_FLORA, real producer-guild growth has now run
    const flora = gen.world.animalWorld.plantWorld.plants.filter((p) => !matIds.has(p.id));
    expect(flora.length).toBeGreaterThan(0);
    const guildsSeen = new Set(flora.map((p) => p.originGuild));
    // Not every plant should be the same guild -- real local chemistry
    // should differentiate, not produce one monoculture species everywhere.
    expect(guildsSeen.size).toBeGreaterThan(1);
    for (const guild of guildsSeen) {
      if (guild === undefined) continue; // only the harsh-world fallback leaves this unset
      expect(["chemo", "photoMat", "nFixer"]).toContain(guild);
    }
  });

  it("scales pioneer flora by real local producer biomass, not a uniform random roll", () => {
    const gen = createBarrenGenesisWorld({ width: 30, height: 30, seed: 404 });
    advanceToEpoch(gen, "E1B_MICROBIAL");
    const matIds = new Set(gen.world.animalWorld.plantWorld.plants.map((m) => m.id));
    stepGenesis(gen, gen.config.microbialSteps); // -> E2_FLORA
    // Compare only within the newly-spawned pioneer-flora population --
    // mixing in the earlier microbial mats would compare across two
    // different scale conventions (mats: 0.07-0.13, flora: 0.52-0.84) and
    // defeat the point of the check.
    const flora = gen.world.animalWorld.plantWorld.plants.filter((p) => !matIds.has(p.id));
    expect(flora.length).toBeGreaterThan(1);
    // Spot-check: a cell whose real functional-web producer biomass is
    // larger should get a visibly larger plant (bigger leavesCarb) than one
    // with smaller real biomass, confirming scale actually tracks the real
    // simulation state rather than being independent of it.
    const withBiomass = flora.map((p) => {
      const dom = PRODUCER_GUILDS.reduce((sum, g) => sum + gen.functionalWeb.guilds[g].c[p.cellIdx]!, 0);
      return { plant: p, biomass: dom };
    });
    withBiomass.sort((a, b) => b.biomass - a.biomass);
    const richest = withBiomass[0]!;
    const poorest = withBiomass[withBiomass.length - 1]!;
    expect(richest.biomass).toBeGreaterThan(poorest.biomass);
    expect(richest.plant.leavesCarb).toBeGreaterThanOrEqual(poorest.plant.leavesCarb);
  });
});

describe("Epoch 3 — wildlife counts driven by real plant biomass, not a fixed constant", () => {
  it("'auto' (the default) derives a real, food-driven wildlife count: a richer world sustains more", () => {
    // Two worlds, same seed/size, but a real-biomass difference forced by
    // a milder temperature offset for one -- more real plant growth should
    // genuinely translate into more real derived wildlife, not just a
    // repeated constant.
    const sparse = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404, temperatureOffsetC: -12 });
    advanceToEpoch(sparse, "E3_WILDLIFE");
    const sparseBiomass = sparse.world.animalWorld.plantWorld.plants
      .filter((p) => p.alive)
      .reduce((s, p) => s + p.leavesCarb + p.leavesProt, 0);
    const sparseAnimals = sparse.world.animalWorld.animals.length;

    const rich = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404, temperatureOffsetC: 6 });
    advanceToEpoch(rich, "E3_WILDLIFE");
    const richBiomass = rich.world.animalWorld.plantWorld.plants
      .filter((p) => p.alive)
      .reduce((s, p) => s + p.leavesCarb + p.leavesProt, 0);
    const richAnimals = rich.world.animalWorld.animals.length;

    expect(richBiomass).toBeGreaterThan(sparseBiomass);
    expect(richAnimals).toBeGreaterThan(sparseAnimals);
  });

  it("never fabricates headcounts: every real-biomass-derived small/large/predator count traces to the real summed leaf biomass at colonization time", () => {
    const gen = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404 });
    advanceToEpoch(gen, "E3_WILDLIFE");
    const bySpecies: Record<string, number> = {};
    for (const a of gen.world.animalWorld.animals) {
      bySpecies[a.spec.speciesId] = (bySpecies[a.spec.speciesId] ?? 0) + 1;
    }
    // With real plant life present (this config isn't a barren edge case),
    // "auto" should produce a real, nonzero population of each kind -- not
    // zero (which would mean the derivation silently failed) and not the
    // old fixed defaults (36/24/6), which this real, smaller 20x20 world's
    // real biomass does not support.
    expect(bySpecies.small_herbivore ?? 0).toBeGreaterThan(0);
    expect(bySpecies.large_herbivore ?? 0).toBeGreaterThan(0);
    expect(bySpecies.small_herbivore).not.toBe(36);
    expect(bySpecies.large_herbivore).not.toBe(24);
  });

  it("an explicit override (including zero) is honored exactly and never second-guessed by real biomass", () => {
    const gen = createBarrenGenesisWorld({
      width: 20,
      height: 20,
      seed: 404,
      predatorCount: 0,
      smallPreyCount: 5,
      largePreyCount: 3,
    });
    advanceToEpoch(gen, "E3_WILDLIFE");
    const bySpecies: Record<string, number> = {};
    for (const a of gen.world.animalWorld.animals) {
      bySpecies[a.spec.speciesId] = (bySpecies[a.spec.speciesId] ?? 0) + 1;
    }
    expect(bySpecies.predator ?? 0).toBe(0);
    expect(bySpecies.small_herbivore).toBe(5);
    expect(bySpecies.large_herbivore).toBe(3);
  });

  it("is bit-for-bit deterministic across independent runs with the same seed", () => {
    const a = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404 });
    advanceToEpoch(a, "E3_WILDLIFE");
    const b = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404 });
    advanceToEpoch(b, "E3_WILDLIFE");
    expect(a.world.animalWorld.animals.length).toBe(b.world.animalWorld.animals.length);
    for (let i = 0; i < a.world.animalWorld.animals.length; i++) {
      expect(a.world.animalWorld.animals[i]!.spec.speciesId).toBe(b.world.animalWorld.animals[i]!.spec.speciesId);
      expect(a.world.animalWorld.animals[i]!.cellIdx).toBe(b.world.animalWorld.animals[i]!.cellIdx);
    }
  });
});

describe("Epoch 3B — generalist-omnivore ('hominid') population bridges wildlife and humans", () => {
  it("deriveHominidCountFromBiomass is genuinely monotonic in real combined plant+prey food", () => {
    // Tested directly against synthetic food values rather than through
    // the full terrain pipeline: this project's own temperature/terrain
    // knobs don't reliably produce a wide enough real biomass spread to
    // show this without risking a near-saturated, confounded comparison
    // (the same trap that initially hid a real bug in the wildlife-count
    // derivation this rung's design deliberately avoided repeating).
    const steps = [0, 10, 30, 80, 300];
    let prev = -1;
    for (const food of steps) {
      const count = deriveHominidCountFromBiomass(food, 0);
      expect(count).toBeGreaterThanOrEqual(prev);
      prev = count;
    }
    expect(deriveHominidCountFromBiomass(0, 0)).toBe(0);
    expect(deriveHominidCountFromBiomass(300, 0)).toBeGreaterThan(deriveHominidCountFromBiomass(10, 0));
    // Prey biomass and leaf biomass are genuinely interchangeable inputs
    // (both real food for a real generalist omnivore, no invented
    // weighting between them): the same total food, split either way,
    // derives the same headcount.
    expect(deriveHominidCountFromBiomass(60, 40)).toBe(deriveHominidCountFromBiomass(40, 60));
  });

  it("never fabricates a population: spawns real, already-defined hominid-niche species, nonzero on a real living world", () => {
    const gen = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404 });
    advanceToEpoch(gen, "E3B_HOMINID");
    const hominids = gen.world.animalWorld.animals.filter(isHominidAnimal);
    expect(hominids.length).toBeGreaterThan(0);
    for (const h of hominids) {
      expect(h.spec.diet).toBe("omnivore");
      expect(h.spec.isPredator).toBe(false);
    }
  });

  it("an explicit override (including zero) is honored exactly and never second-guessed by real biomass", () => {
    const gen = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404, hominidCount: 3 });
    advanceToEpoch(gen, "E3B_HOMINID");
    const hominids = gen.world.animalWorld.animals.filter(isHominidAnimal);
    expect(hominids.length).toBe(3);

    const zero = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404, hominidCount: 0 });
    advanceToEpoch(zero, "E3B_HOMINID");
    expect(zero.world.animalWorld.animals.some(isHominidAnimal)).toBe(false);
  });

  it("real species diversity: a genuine mix of forager- and hunter-niche individuals appears on a real seed, not one uniform species", () => {
    // seed=27 on {width:20,height:20,hominidCount:6} is the same real,
    // found-by-search scenario already used for the initialSkill tests
    // below -- independently confirmed (by direct measurement) to
    // produce a real, nonzero split of both niches, not an all-one-kind
    // degenerate case that would make this test pass vacuously.
    const gen = createBarrenGenesisWorld({ width: 20, height: 20, seed: 27, hominidCount: 6 });
    advanceToEpoch(gen, "E3B_HOMINID");
    const hominids = gen.world.animalWorld.animals.filter(isHominidAnimal);
    const foragers = hominids.filter((h) => h.spec.speciesId === "hominid_forager");
    const hunters = hominids.filter((h) => h.spec.speciesId === "hominid_hunter");
    expect(foragers.length).toBeGreaterThan(0);
    expect(hunters.length).toBeGreaterThan(0);
    // The two niches really do differ only in huntingSkill, on the
    // stated +-0.15 convention around the shared omnivore_forager
    // baseline (0.65) -- not some other invented, unrelated stat.
    for (const h of foragers) {
      expect(h.spec.huntingSkill).toBe(0.5);
      expect(h.spec.diet).toBe("omnivore");
    }
    for (const h of hunters) {
      expect(h.spec.huntingSkill).toBe(0.8);
      expect(h.spec.diet).toBe("omnivore");
    }
  });

  it("the epoch gate cannot stall forever on local extinction: progresses to E4_HUMANITY even when the hominid population dies out within its own epoch", () => {
    // Real, directly observed on a small/harsh config before this gate was
    // fixed: an early generalist-omnivore cohort can go fully extinct
    // against an already-established predator population within this
    // epoch's own step budget. Gating progression on survival would stall
    // the whole simulation forever when that happens -- confirmed via a
    // bounded real run that previously hit 5000 steps without advancing.
    const gen = createBarrenGenesisWorld({
      width: 14,
      height: 14,
      seed: 606,
      predatorCount: 1,
      smallPreyCount: 10,
      largePreyCount: 6,
    });
    let steps = 0;
    while (gen.epoch !== "E4_HUMANITY" && steps < 2000) {
      stepGenesis(gen, 1, true);
      steps++;
    }
    expect(gen.epoch).toBe("E4_HUMANITY");
    expect(steps).toBeLessThan(2000);
  });

  it("is bit-for-bit deterministic across independent runs with the same seed", () => {
    const a = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404 });
    advanceToEpoch(a, "E3B_HOMINID");
    const b = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404 });
    advanceToEpoch(b, "E3B_HOMINID");
    expect(a.world.animalWorld.animals.length).toBe(b.world.animalWorld.animals.length);
    for (let i = 0; i < a.world.animalWorld.animals.length; i++) {
      expect(a.world.animalWorld.animals[i]!.spec.speciesId).toBe(b.world.animalWorld.animals[i]!.spec.speciesId);
      expect(a.world.animalWorld.animals[i]!.cellIdx).toBe(b.world.animalWorld.animals[i]!.cellIdx);
    }
  });
});

describe("Epoch 4 — founding band genuinely continues real surviving hominids, not just independently-authored defaults", () => {
  it("founders' dependents and lipid reserves trace to a real surviving hominid's own physiological state when hominids exist", () => {
    const gen = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404, hominidCount: 6 });
    advanceToEpoch(gen, "E3B_HOMINID");
    const survivors = gen.world.animalWorld.animals.filter(isHominidAnimal);
    expect(survivors.length).toBeGreaterThan(0);
    advanceToEpoch(gen, "E4_HUMANITY");

    for (let i = 0; i < gen.world.npcs.length; i++) {
      const founder = gen.world.npcs[i]!;
      const survivor = survivors[i % survivors.length]!;
      expect(founder.dependents).toBe(survivor.dependents);
      const referenceLipid = survivor.spec.targetMass * survivor.spec.targetFatRatio;
      const expectedLipidScale = Math.min(2.0, Math.max(0.3, survivor.bodyLipid / referenceLipid));
      expect(founder.lipidPool).toBeCloseTo(0.22 * expectedLipidScale, 9);
    }
  });

  it("founders' initialSkill traces to a real survivor's own lifetime HUNT_PREY count, not just an authored default", () => {
    // seed=14 on {width:20,height:20,hominidCount:6} is a real, found-by-
    // search scenario whose survivors have a varied, nonzero spread of
    // real hunting-bout counts at the exact transition moment (not
    // forced to be nonzero via any override on the count itself). Not
    // seed=27 (used elsewhere in this file for the species-diversity
    // test): re-searched after the hominid-niche species split changed
    // real per-individual hunting behavior enough that seed=27's own
    // survivors here now hunt zero times each.
    const gen = createBarrenGenesisWorld({ width: 20, height: 20, seed: 14, hominidCount: 6 });
    let survivorsAtTransition: typeof gen.world.animalWorld.animals = [];
    while (gen.epoch !== "E4_HUMANITY") {
      const wasE3B = gen.epoch === "E3B_HOMINID";
      stepGenesis(gen, 1, true);
      if (wasE3B && (gen.epoch as string) === "E4_HUMANITY") {
        survivorsAtTransition = gen.world.animalWorld.animals.filter(
          (a) => a.alive && isHominidAnimal(a),
        );
      }
    }
    // Confirms this scenario actually exercises a real, varied spread of
    // hunting experience -- not a degenerate all-zero case that would
    // make this test pass vacuously regardless of the real formula.
    const huntCounts = survivorsAtTransition.map((s) => s.actionCounts.HUNT_PREY);
    expect(huntCounts.some((h) => h > 0)).toBe(true);
    expect(new Set(huntCounts).size).toBeGreaterThan(1);

    for (let i = 0; i < gen.world.npcs.length; i++) {
      const founder = gen.world.npcs[i]!;
      const survivor = survivorsAtTransition[i % survivorsAtTransition.length]!;
      const prof = gen.config.profiles[i % gen.config.profiles.length]!;
      const baselineSkill = prof.initialSkill ?? 0.35;
      const ceilingDelta = Math.max(0, survivor.spec.huntingSkill - baselineSkill);
      const expectedBoost = (ceilingDelta * survivor.actionCounts.HUNT_PREY) / (20 + survivor.actionCounts.HUNT_PREY);
      const expectedSkill = Math.min(1.4, baselineSkill + expectedBoost);
      expect(founder.huntingSkill).toBeCloseTo(expectedSkill, 9);
    }
  });

  it("falls back exactly to the authored profile defaults when the hominid rung left no real survivors", () => {
    const gen = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404, hominidCount: 0 });
    advanceToEpoch(gen, "E3B_HOMINID");
    expect(gen.world.animalWorld.animals.some(isHominidAnimal)).toBe(false);
    advanceToEpoch(gen, "E4_HUMANITY");

    for (let i = 0; i < gen.world.npcs.length; i++) {
      const founder = gen.world.npcs[i]!;
      const prof = gen.config.profiles[i]!;
      expect(founder.dependents).toBe(prof.dependents ?? 0);
      expect(founder.lipidPool).toBeCloseTo(0.22 * (prof.initialLipidScale ?? 1.0), 9);
      expect(founder.huntingSkill).toBe(prof.initialSkill ?? 0.35);
    }
  });

  it("founding band SIZE is the real hominid survivor count at the E3B->E4 transition, not a fixed authored number", () => {
    // Step manually (rather than advanceToEpoch twice) to snapshot the
    // real survivor count at the EXACT transition moment -- the same
    // state colonizeHumans itself reads -- rather than at E3B entry,
    // which would be a pre-attrition count and not what band size
    // actually derives from.
    const gen = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404, hominidCount: 6 });
    let survivorsAtTransition = -1;
    while (gen.epoch !== "E4_HUMANITY") {
      const wasE3B = gen.epoch === "E3B_HOMINID";
      stepGenesis(gen, 1, true);
      if (wasE3B && (gen.epoch as string) === "E4_HUMANITY") {
        survivorsAtTransition = gen.world.animalWorld.animals.filter(
          (a) => a.alive && isHominidAnimal(a),
        ).length;
      }
    }
    expect(survivorsAtTransition).toBeGreaterThan(0); // this scenario is known to leave real survivors
    expect(gen.world.npcs.length).toBe(Math.max(2, survivorsAtTransition));
  });

  it("a single real survivor still founds a minimally viable two-person band (stated floor, not an ecological claim)", () => {
    // seed=1 on the default 30x30 config is a real, directly observed
    // case of the hominid rung leaving exactly one survivor by E4 --
    // found by scanning seeds, not chosen to force the outcome via an
    // explicit hominidCount override.
    const gen = createBarrenGenesisWorld({ width: 30, height: 30, seed: 1 });
    let survivorsAtTransition = -1;
    while (gen.epoch !== "E4_HUMANITY") {
      const wasE3B = gen.epoch === "E3B_HOMINID";
      stepGenesis(gen, 1, true);
      if (wasE3B && (gen.epoch as string) === "E4_HUMANITY") {
        survivorsAtTransition = gen.world.animalWorld.animals.filter(
          (a) => a.alive && isHominidAnimal(a),
        ).length;
      }
    }
    expect(survivorsAtTransition).toBe(1);
    expect(gen.world.npcs.length).toBe(2);
  });

  it("is bit-for-bit deterministic across independent runs with the same seed", () => {
    const a = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404 });
    advanceToEpoch(a, "E4_HUMANITY");
    const b = createBarrenGenesisWorld({ width: 20, height: 20, seed: 404 });
    advanceToEpoch(b, "E4_HUMANITY");
    expect(a.foundingCell).toBe(b.foundingCell);
    expect(a.world.npcs.map((n) => ({ dependents: n.dependents, lipidPool: n.lipidPool }))).toEqual(
      b.world.npcs.map((n) => ({ dependents: n.dependents, lipidPool: n.lipidPool })),
    );
  });
});

describe("Earned epoch gates (no bare timers)", () => {
  it("blocks E4_HUMANITY if the decomposer loop is absent even after wildlifeSteps elapse", () => {
    const gen = createBarrenGenesisWorld({ width: 16, height: 16, seed: 404 });
    advanceToEpoch(gen, "E3_WILDLIFE");
    // Remove decomposers conservatively to simulate a broken nutrient loop
    gen.functionalWeb.guilds.decomposer.c.fill(0);
    gen.functionalWeb.guilds.decomposer.n.fill(0);
    gen.functionalWeb.guilds.decomposer.p.fill(0);
    gen.epochTick = gen.config.wildlifeSteps + 50;
    const gate = evaluateEpochGate(gen);
    expect(gate.ready).toBe(false);
    expect(gate.reason).toContain("decomposers");
  });
});
