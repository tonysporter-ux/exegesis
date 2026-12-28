/**
 * PROVENANCE: verbatim-logic port from the same source workspace as
 * `@ecology/*`, `src/npc/humanoid.ts`, and `src/world/construction.ts`
 * (see those files' headers) -- `genesis.ts`, `exegesis-unified`, branch
 * `drive-web-w1`, commit `79f35e4` (`packages/world-engine/src/drive-web/
 * genesis.ts`). Third and final module of the world-engine layer of the
 * `drive-web-w1` chain (per
 * `docs/design/drive-web-world-integration-plan.md`, option C) --
 * depends on `@ecology/index`, `@knot/index`, `./construction`, and
 * `./humanoid` (all already ported), confirmed via the same
 * `grep -n "^import"` check that ordered this task's ports
 * (`humanoid.ts` -> `construction.ts` -> `genesis.ts`).
 *
 * This is the actual "run world-history once, offline" orchestrator that
 * option C calls for: `createBarrenGenesisWorld` -> `advanceToEpoch`/
 * `stepGenesis` runs tectonics -> hydrology -> microbial mats -> flora ->
 * wildlife -> a founding human band through the exact epoch-gated
 * progression below. Per option C, this module is run ONCE, OFFLINE,
 * BEFORE a game's present moment begins -- the live grid physics in
 * `stepGenesis`/`stepHumanoidWorld` never run during actual gameplay.
 * Translating a finished run's final `GenesisWorldState` into
 * `@world/sites.ts`'s `SiteGraph` and seeding founding `Npc`s' `Knot`s
 * with derived historical events is the separate, NEW translation-layer
 * work (Task #65) -- not attempted in this port, which is a straight,
 * verbatim-logic port of the generator itself.
 *
 * Placed in `src/world/` alongside `sites.ts` and the just-ported
 * `construction.ts` (not `src/npc/`): this module orchestrates the
 * world/terrain layer, not per-NPC physiology.
 *
 * Two import-path fixes, same pattern as every prior module in this
 * chain:
 *   - `@ecology/drive-web/index` -> `@ecology/index` (confirmed to
 *     export every name this file imports from it: `auditGeologyConservation`,
 *     `computeAnimalAndCarcassTotals`, `computeFunctionalWebTotals`,
 *     `computeGuildTotals`, `computePlantTotals`, `createBarrenGeology`,
 *     `createFunctionalWeb`, `DEFAULT_GEOLOGY_CONFIG`, `DEFAULT_SPECIES`,
 *     `seedFunctionalWeb`, `spawnAnimalInCell`, `spawnPlantInCell`,
 *     `stepAnimalWorld`, `stepFunctionalWeb`, `stepHydrology`,
 *     `isLandCell`, `nearestLandCell`, `stepPlantWorld`, `stepTectonics`,
 *     `sumElementalTotals`, `triggerGeologicEvent`, and the
 *     `FunctionalWebState`/`GeologicEventKind`/`GeologyAudit`/
 *     `GeologyConfig`/`GeologyState` types -- each verified present via
 *     `grep` before this file was written).
 *   - `./humanoid` -> `@npc/humanoid` (this project's real location for
 *     the just-ported `humanoid.ts`, under `src/npc/` rather than
 *     alongside `construction.ts`/`genesis.ts` in `src/world/`; the
 *     relative `./construction` import is unchanged since both files
 *     live in `src/world/`).
 * No logic change.
 *
 * Original header follows, unchanged:
 *
 * Epochal Genesis Orchestrator: Barren Crust -> Hydrology -> Flora -> Wildlife -> Humanity (Phase W4).
 *
 * Enforces strict simpler -> more complex emergence on grids up to 30x30+ (900 cells):
 *   - E0_TECTONICS : Bare mineral rock crust uplifts into mountains, ridges & rift basins.
 *   - E1_HYDROLOGY : Orographic rainfall carves rivers, waterfalls & lakes, weathering
 *                    crustal N/P into alluvial floodplains and drying leeward rain shadows.
 *   - E2_FLORA     : Pioneer plants colonize wet alluvial soils first, fixing solar energy
 *                    and building organic DOM topsoil outward from river valleys.
 *   - E3_WILDLIFE  : Herbivores (hares, deer/mammoths) and predators radiate into niches.
 *   - E4_HUMANITY  : A founding human band arrives on the most fertile valley terrace and
 *                    runs the full 11-drive web (Phase W3).
 *
 * Strictly deterministic and mass/energy conserving (< 1e-9 drift within every epoch).
 */

import { createRng, type Seed } from "@core/rng";
import { recordEvent } from "@knot/index";
import {
  auditGeologyConservation,
  computeAnimalAndCarcassTotals,
  computeFunctionalWebTotals,
  computeGuildTotals,
  computePlantTotals,
  createBarrenGeology,
  createFunctionalWeb,
  DEFAULT_GEOLOGY_CONFIG,
  DEFAULT_SPECIES,
  dominantProducerGuild,
  seedFunctionalWeb,
  spawnAnimalInCell,
  spawnPlantInCell,
  stepAnimalWorld,
  stepFunctionalWeb,
  stepHydrology,
  isLandCell,
  nearestLandCell,
  stepPlantWorld,
  stepTectonics,
  sumElementalTotals,
  triggerGeologicEvent,
  type FunctionalWebState,
  type GeologicEventKind,
  type GeologyAudit,
  type GeologyConfig,
  type GeologyState,
  type GuildId,
} from "@ecology/index";
export { triggerGeologicEvent, type GeologicEventKind };
import {
  buildOneComponentAtCell,
  computeStructureTotals,
  decayAbandonedStructures,
  evaluateStructurePhysics,
  type PlacementReceipt,
  type StructureSite,
} from "./construction";
import {
  computeHumanoidTotals,
  createHumanoidWorld,
  spawnHumanoidInCell,
  stepHumanoidWorld,
  type HumanoidNpcProfile,
  type HumanoidWorldState,
} from "@npc/humanoid";

export type GenesisEpoch =
  | "E0_TECTONICS"
  | "E1_HYDROLOGY"
  | "E1B_MICROBIAL"
  | "E2_FLORA"
  | "E3_WILDLIFE"
  | "E3B_HOMINID"
  | "E4_HUMANITY";

export const EPOCH_ORDER: readonly GenesisEpoch[] = [
  "E0_TECTONICS",
  "E1_HYDROLOGY",
  "E1B_MICROBIAL",
  "E2_FLORA",
  "E3_WILDLIFE",
  "E3B_HOMINID",
  "E4_HUMANITY",
];

export interface GenesisConfig {
  readonly width: number;
  readonly height: number;
  readonly seed: Seed;
  readonly temperatureOffsetC: number;
  /** Explicit count overrides, or `"auto"` (the default) to derive the
   * real count from how much real plant biomass this world actually grew
   * -- see `deriveWildlifeCountsFromBiomass`'s stated, explicit saturating
   * conversion. An explicit number is an exact override (including 0, e.g.
   * for a deliberately predator-free test scenario) and is never
   * second-guessed by the real-biomass figure. */
  readonly predatorCount: number | "auto";
  readonly smallPreyCount: number | "auto";
  readonly largePreyCount: number | "auto";
  /** Same `"auto"`/explicit-override convention as the wildlife counts
   * above, for the Epoch 3B generalist-omnivore ("hominid") population --
   * see `deriveHominidCountFromBiomass` and `colonizeHominids`. */
  readonly hominidCount: number | "auto";
  readonly sharingEnabled: boolean;
  readonly profiles: readonly HumanoidNpcProfile[];
  /** Geologic & succession step durations before auto-advancing to the next epoch. */
  readonly tectonicSteps: number;
  readonly hydrologySteps: number;
  /** Epoch 1B: microbial/lichen mats weather bare rock into the first organic topsoil. */
  readonly microbialSteps: number;
  readonly floraSteps: number;
  readonly wildlifeSteps: number;
  /** Epoch 3B: real generalist-omnivore ("hominid") population forages
   * and is preyed upon alongside the rest of the real wildlife population
   * for this many real ticks before Epoch 4 can begin. */
  readonly hominidSteps: number;
  readonly geology?: Partial<GeologyConfig>;
}

export const DEFAULT_GENESIS_CONFIG: GenesisConfig = {
  width: 30,
  height: 30,
  seed: 404,
  temperatureOffsetC: -1,
  predatorCount: "auto",
  smallPreyCount: "auto",
  largePreyCount: "auto",
  hominidCount: "auto",
  sharingEnabled: true,
  profiles: [
    { obligateReproCost: 1.35, dependents: 1, initialSkill: 0.25, initialToolMastery: 0.08 },
    { obligateReproCost: 1.35, dependents: 1, initialSkill: 0.25, initialToolMastery: 0.08 },
    { obligateReproCost: 1.35, dependents: 0, initialSkill: 0.22, initialToolMastery: 0.06 },
    { obligateReproCost: 0.42, dependents: 0, initialSkill: 0.28, initialToolMastery: 0.08 },
    { obligateReproCost: 0.42, dependents: 0, initialSkill: 0.28, initialToolMastery: 0.08 },
    { obligateReproCost: 0.42, dependents: 0, initialSkill: 0.25, initialToolMastery: 0.06 },
    { obligateReproCost: 0.45, dependents: 0, initialSkill: 0.24, initialToolMastery: 0.06 },
    { obligateReproCost: 1.25, dependents: 0, initialSkill: 0.22, initialToolMastery: 0.06 },
  ],
  tectonicSteps: 24,
  hydrologySteps: 45,
  microbialSteps: 26,
  floraSteps: 32,
  wildlifeSteps: 18,
  // Restored to its original, ecologically-motivated value after being
  // cut 16 -> 8 -> 4 under CI performance-budget pressure that later
  // measurement showed was mostly CI run-to-run noise, not a real cost
  // from this epoch (see ARCHITECTURE.md: a same-commit CI re-run both
  // failed and passed with zero code changes; the 2500ms budget was
  // raised to 4000ms as a result). With that resolved, 4 steps turned
  // out to be too short to matter ecologically: a real 25-seed sweep on
  // the default 30x30 world showed 0% hominid-population extinction by
  // E4 at 4 steps (survivors 5-12, barely different from the initial
  // spawn) versus a real, meaningful-but-uncommon 8% extinction rate at
  // 16 steps (survivors ranging 0-9) -- i.e. 4 steps was ending the
  // epoch before real predation/competition had time to do anything.
  // 16 steps costs ~1088ms mean / ~1216ms max locally across that same
  // sweep (vs ~927ms/~1169ms at 4 steps), leaving real margin under the
  // 4000ms budget even accounting for CI's demonstrated 2-3x slowdown.
  hominidSteps: 16,
};

export interface GenesisWorldState {
  readonly config: GenesisConfig;
  readonly geology: GeologyState;
  readonly world: HumanoidWorldState;
  /** Physical modular structures built one component at a time per tile. */
  readonly structures: Map<number, StructureSite>;
  /** Compressed symbolic functional ecological web (microbes, decomposers, N-fixers, phages, grazers, detritivores). */
  readonly functionalWeb: FunctionalWebState;
  /** Rolling log of recent component placements for chronicle & UI inspection. */
  readonly recentPlacements: PlacementReceipt[];
  /** Ongoing geologic activity multiplier after E0 (0 = static, 1 = active, 2 = highly dynamic). */
  geologyActivity: number;
  epoch: GenesisEpoch;
  epochTick: number;
  microbesColonized: boolean;
  floraColonized: boolean;
  wildlifeColonized: boolean;
  hominidsColonized: boolean;
  humansColonized: boolean;
  foundingCell: number;
}

function addColonistMassToLedger(
  world: HumanoidWorldState,
  delta: ReturnType<typeof computePlantTotals>,
): void {
  const ledger = world.substrate.ledger as {
    initialC: number;
    initialN: number;
    initialP: number;
    initialH2o: number;
    initialORedox: number;
    initialEnergy: number;
  };
  ledger.initialC += delta.totalC;
  ledger.initialN += delta.totalN;
  ledger.initialP += delta.totalP;
  ledger.initialH2o += delta.totalH2o;
  ledger.initialORedox += delta.totalORedox;
  ledger.initialEnergy += delta.storedChemicalEnergy;
}

/** Creates a 100% barren mineral world at Epoch 0 (zero DOM, zero flora, zero fauna, zero people). */
export function createBarrenGenesisWorld(partial: Partial<GenesisConfig> = {}): GenesisWorldState {
  const config: GenesisConfig = { ...DEFAULT_GENESIS_CONFIG, ...partial };
  const world = createHumanoidWorld({
    animalWorld: {
      plantWorld: {
        substrate: {
          width: config.width,
          height: config.height,
          seed: config.seed,
          rotationPeriodTicks: 24,
          orbitalPeriodTicks: 200,
          heterogeneity: 0.14,
          initialH2oSoil: 8.6,
          initialH2oVapor: 3.4,
          initialDomCarb: 0,
          initialDomProt: 0,
          initialDomLipid: 0,
        },
        initialPlantsPerCell: 0,
        vMaxPhoto: 0.72,
        allowGermination: true,
        maxPlantsPerCell: 2,
      },
      populations: [],
      temperatureOffsetC: config.temperatureOffsetC,
      allowReproduction: true,
      maxAnimals: Math.max(120, Math.floor((config.width * config.height) / 5)),
    },
    profiles: [],
    sharingEnabled: config.sharingEnabled,
    imitationEnabled: true,
  });

  const geology = createBarrenGeology(world.substrate, {
    ...DEFAULT_GEOLOGY_CONFIG,
    tectonicSteps: config.tectonicSteps,
    hydrologySteps: config.hydrologySteps,
    ...config.geology,
  });

  return {
    config,
    geology,
    world,
    structures: new Map<number, StructureSite>(),
    functionalWeb: createFunctionalWeb(world.substrate),
    recentPlacements: [],
    geologyActivity: 1,
    epoch: "E0_TECTONICS",
    epochTick: 0,
    microbesColonized: false,
    floraColonized: false,
    wildlifeColonized: false,
    hominidsColonized: false,
    humansColonized: false,
    foundingCell: Math.floor((config.height / 2) * config.width + config.width / 2),
  };
}

/**
 * Epoch 1B entry: the simplest life. Seeds the conserved symbolic functional web
 * (chemo-producers, phototroph mats, N-fixers, decomposers, phages, microbe grazers,
 * and detritivores) plus tiny pioneer lichen-like mats on damp LAND rock.
 */
export function colonizeMicrobialMats(gen: GenesisWorldState): number {
  if (gen.microbesColonized) return 0;
  gen.microbesColonized = true;
  const { world } = gen;
  const sub = world.substrate;
  const pw = world.animalWorld.plantWorld;
  const fwAdded = seedFunctionalWeb(gen.functionalWeb, sub, gen.config.seed);
  addColonistMassToLedger(world, fwAdded);

  // Candidate land cells, gated by the same minimal physical habitability
  // floor this function always used (some warmth, some soil moisture).
  // Which of those cells gets a visible pioneer mat, which producer
  // guild it represents, and how much biomass it's scaled to, now comes
  // from the functional web's own just-seeded producer-guild biomass
  // (real, habitat-conditioned -- wet cells seed chemo/photoMat/nFixer,
  // damp land gets a smaller photoMat/nFixer top-up; see
  // `seedFunctionalWeb`) instead of a separately invented habitability
  // score. See docs/ARCHITECTURE.md for the full rationale.
  const cands: { idx: number; guild: GuildId; biomass: number }[] = [];
  for (let i = 0; i < sub.size; i++) {
    if (!isLandCell(sub, i)) continue;
    const temp = sub.temperatureC[i]! + world.animalWorld.temperatureOffsetC;
    if (temp < -4 || sub.h2oSoil[i]! < 1.2) continue;
    const dom = dominantProducerGuild(gen.functionalWeb, i);
    if (dom) cands.push({ idx: i, guild: dom.guild, biomass: dom.totalBiomass });
  }
  cands.sort((a, b) => b.biomass - a.biomass || a.idx - b.idx);
  const count = Math.min(cands.length, Math.max(3, Math.floor(sub.size * 0.24)));
  const maxBiomass = cands.length > 0 ? cands[0]!.biomass : 0;
  const spawned = [];
  for (let k = 0; k < count; k++) {
    const c = cands[k]!;
    // Real producer biomass drives scale, not a random roll: a cell with
    // twice the real biomass of another gets a visibly larger pioneer
    // mat. The 0.07-0.13 range is a stated, explicit convention matching
    // this function's pre-existing tiny-pioneer-mat magnitude -- not
    // derived from any physical constant.
    const frac = maxBiomass > 0 ? c.biomass / maxBiomass : 0;
    const scale = 0.07 + frac * 0.06;
    spawned.push(spawnPlantInCell(pw, c.idx, scale, c.guild));
  }
  if (spawned.length > 0) addColonistMassToLedger(world, computePlantTotals(spawned));
  return spawned.length;
}

/** Epoch 2 entry: pioneer flora colonizes wet, weathered alluvial riverbanks & valleys first. */
export function colonizePioneerFlora(gen: GenesisWorldState): number {
  if (gen.floraColonized) return 0;
  gen.floraColonized = true;
  const { world } = gen;
  const sub = world.substrate;
  const pw = world.animalWorld.plantWorld;
  const rng = createRng(gen.config.seed).child("genesis-pioneer-flora");

  // By this point real, chemistry-gated growth (`stepFunctionalWeb`,
  // itself gated on local CO2/soil-water/N/P -- see `growProducer` in
  // functionalWeb.ts) has had `microbialSteps` real ticks to run since
  // `colonizeMicrobialMats` seeded the functional web, so producer-guild
  // biomass now meaningfully differs cell to cell, reflecting which real
  // local chemistry actually supports more primary production. This
  // replaces the separately invented alluvial-habitability score
  // (sediment/water-flux/mineral/humus weighted sum) this function used
  // before. See docs/ARCHITECTURE.md for the full rationale.
  const candidates: { idx: number; guild?: GuildId; biomass: number }[] = [];
  for (let i = 0; i < sub.size; i++) {
    const temp = sub.temperatureC[i]! + world.animalWorld.temperatureOffsetC;
    if (!isLandCell(sub, i) || temp < 3.5) continue;
    const dom = dominantProducerGuild(gen.functionalWeb, i);
    if (dom) candidates.push({ idx: i, guild: dom.guild, biomass: dom.totalBiomass });
  }

  if (candidates.length === 0) {
    // Harsh world: real producer-guild biomass never took hold anywhere
    // warm enough for land plants. Pioneers (lichen/moss-like) still take
    // any land cell holding some moisture -- same fallback this function
    // always had -- left untagged (no `guild`): there is no real biomass
    // here to honestly attribute a guild to.
    for (let i = 0; i < sub.size; i++) {
      if (isLandCell(sub, i) && sub.h2oSoil[i]! > 1) candidates.push({ idx: i, biomass: sub.h2oSoil[i]! });
    }
  }

  candidates.sort((a, b) => b.biomass - a.biomass || a.idx - b.idx);
  // Seed pioneer vegetation across the top ~36% of candidate cells --
  // same coverage convention this function used before this change (a
  // stated, explicit convention, not derived from any real ecological
  // constant) -- so succession still spreads outward organically.
  const targetCount = Math.min(candidates.length, Math.max(4, Math.floor(sub.size * 0.36)));
  const maxBiomass = candidates.length > 0 ? candidates[0]!.biomass : 0;
  const spawned = [];
  for (let k = 0; k < targetCount; k++) {
    const c = candidates[k]!;
    // Real producer biomass drives scale (a cell with twice the real
    // biomass of another gets a visibly larger stand), with a little
    // residual jitter so equally-scored cells aren't identical twins --
    // the 0.52-0.84 range matches this function's pre-existing scale
    // convention.
    const frac = maxBiomass > 0 ? c.biomass / maxBiomass : 0;
    const scale = 0.52 + frac * 0.26 + rng.next() * 0.06;
    spawned.push(spawnPlantInCell(pw, c.idx, scale, c.guild));
  }

  addColonistMassToLedger(world, computePlantTotals(spawned));
  return spawned.length;
}

/** Epoch 3 entry: herbivores & predators colonize ecologically productive valleys & highlands. */
/**
 * NEW (not part of the drive-web-w1 port): derives real wildlife
 * population sizes from how much real plant biomass this world actually
 * grew, instead of a fixed config constant with no relationship to food
 * availability.
 *
 * An earlier version of this function tried to reuse this project's own
 * already-validated Rosenzweig-MacArthur tri-trophic model
 * (`integrateTriTrophic`, `src/ecology/odeTarget.ts`) directly, running
 * it to its long-run average state with `K` set to the real leaf
 * biomass. Testing that against real genesis output caught a real
 * problem before it shipped: that model's own validated behavior at
 * these rate parameters is the textbook "paradox of enrichment" --
 * raising `K` mostly grows the herbivore population's OSCILLATION
 * AMPLITUDE, not its time-averaged standing count, which stayed nearly
 * flat across a wide range of real biomass values actually produced by
 * this project's worlds (confirmed by direct measurement, not assumed).
 * That's genuinely correct, validated behavior of that model -- just the
 * wrong tool for "more real food should mean more real wildlife" sizing,
 * which needs a monotonic relationship. Reusing tested code is good
 * discipline, but not when the specific validated feature of that code
 * actively works against the thing being computed.
 *
 * What this uses instead: a simple, explicitly-stated saturating
 * (Holling Type II-shaped -- the same functional form `odeTarget.ts`
 * already uses for consumption, re-derived simply here rather than
 * reusing that module's specific, unrelated rate constants) conversion
 * from real total leaf biomass to a herbivore headcount: roughly linear
 * growth with available food at low biomass, saturating at a stated
 * practical ceiling at high biomass instead of growing without bound.
 * `halfSaturation`/`maxHerbivores` are stated, explicit conventions (not
 * derived from any further real constant). Predator headcount uses
 * Lindeman's ten-percent trophic-transfer-efficiency rule (Lindeman,
 * 1942) -- a standard textbook ecological convention, stated explicitly
 * rather than hidden as a magic number -- applied to that herbivore
 * headcount.
 */
function deriveWildlifeCountsFromBiomass(totalLeafBiomass: number): {
  readonly small: number;
  readonly large: number;
  readonly predator: number;
} {
  const biomass = Math.max(0, totalLeafBiomass);
  const halfSaturation = 60; // leaf-biomass units at which headcount reaches half its ceiling
  const maxHerbivores = 90; // practical gameplay/performance ceiling, not an ecological claim
  const herbivoreHeadcount = (maxHerbivores * biomass) / (halfSaturation + biomass);
  const predatorHeadcount = herbivoreHeadcount * 0.1;

  const clamp = (n: number, max: number) => Math.min(max, Math.max(0, Math.round(n)));
  return {
    // Smaller-bodied herbivores are more numerous per unit biomass than
    // larger-bodied ones in real trophic pyramids -- this conversion
    // doesn't distinguish herbivore body size, so the split is a stated,
    // explicit 65/35 convention, not derived from any further real data.
    small: clamp(herbivoreHeadcount * 0.65, 80),
    large: clamp(herbivoreHeadcount * 0.35, 50),
    predator: clamp(predatorHeadcount, 20),
  };
}

export function colonizeWildlife(gen: GenesisWorldState): number {
  if (gen.wildlifeColonized) return 0;
  gen.wildlifeColonized = true;
  const { world, config } = gen;
  const sub = world.substrate;
  const aw = world.animalWorld;
  const rng = createRng(config.seed).child("genesis-wildlife");

  // Compute plant foliage per cell so herbivores settle where food actually grew
  const leafByCell = new Float64Array(sub.size);
  let totalLeafBiomass = 0;
  for (const pl of aw.plantWorld.plants) {
    if (pl.alive) {
      leafByCell[pl.cellIdx] = leafByCell[pl.cellIdx]! + pl.leavesCarb + pl.leavesProt;
      totalLeafBiomass += pl.leavesCarb + pl.leavesProt;
    }
  }

  const greenCells: number[] = [];
  const coolCells: number[] = [];
  const allDryCells: number[] = [];
  for (let i = 0; i < sub.size; i++) {
    if (sub.h2oSoil[i]! >= 15.5) continue;
    allDryCells.push(i);
    if (leafByCell[i]! > 0.12) {
      greenCells.push(i);
      const t = sub.temperatureC[i]! + aw.temperatureOffsetC;
      if (t < 8) coolCells.push(i);
    }
  }
  const herbPool = greenCells.length > 0 ? greenCells : allDryCells;
  const largePool = coolCells.length >= 4 ? [...greenCells, ...coolCells] : herbPool;

  const derived = deriveWildlifeCountsFromBiomass(totalLeafBiomass);
  const smallCount = config.smallPreyCount === "auto" ? derived.small : config.smallPreyCount;
  const largeCount = config.largePreyCount === "auto" ? derived.large : config.largePreyCount;
  const predatorCountResolved = config.predatorCount === "auto" ? derived.predator : config.predatorCount;

  const spawned = [];
  for (let i = 0; i < smallCount; i++) {
    const ci = herbPool[rng.nextInt(0, herbPool.length - 1)]!;
    spawned.push(spawnAnimalInCell(aw, DEFAULT_SPECIES.small_herbivore!, ci, 1.0));
  }
  for (let i = 0; i < largeCount; i++) {
    const ci = largePool[rng.nextInt(0, largePool.length - 1)]!;
    spawned.push(spawnAnimalInCell(aw, DEFAULT_SPECIES.large_herbivore!, ci, 1.0));
  }
  for (let i = 0; i < predatorCountResolved; i++) {
    const ci = herbPool[rng.nextInt(0, herbPool.length - 1)]!;
    spawned.push(spawnAnimalInCell(aw, DEFAULT_SPECIES.predator!, ci, 1.0));
  }

  addColonistMassToLedger(world, computeAnimalAndCarcassTotals(spawned, []));
  return spawned.length;
}

/**
 * NEW (not part of the drive-web-w1 port, though what it spawns is):
 * derives a real headcount for Epoch 3B's generalist-omnivore ("hominid")
 * population from real food already present in this world -- both the
 * real plant leaf biomass `colonizeWildlife` already measured AND the
 * real living herbivore biomass that same rung actually spawned (a
 * genuine ecological dependency: generalist omnivores draw on both
 * sources, unlike the pure herbivores/predator already colonized). Same
 * stated, explicit Holling Type II-shaped saturating form as
 * `deriveWildlifeCountsFromBiomass` (see that function's comment for why
 * a full ODE-equilibrium approach was tried and abandoned), with a
 * smaller ceiling: generalist omnivorous foragers sit above base
 * herbivores in the trophic pyramid, so real ecological theory expects
 * fewer individuals per unit food here, not an arbitrary aesthetic
 * choice. Genuinely never fabricates a population: a world with no real
 * plant or prey biomass derives 0.
 *
 * Exported (unlike `deriveWildlifeCountsFromBiomass`) specifically so its
 * monotonicity can be tested directly against synthetic food values --
 * this project's own real terrain/temperature knobs don't reliably
 * produce a wide enough real biomass spread to demonstrate it end to end
 * without risking the same fragile, nearly-saturated full-pipeline
 * comparison that complicated the earlier wildlife-count work (see that
 * function's comment).
 */
export function deriveHominidCountFromBiomass(totalLeafBiomass: number, totalPreyBiomass: number): number {
  const food = Math.max(0, totalLeafBiomass) + Math.max(0, totalPreyBiomass);
  const halfSaturation = 50; // combined-food units at which headcount reaches half its ceiling
  const maxHominids = 10; // practical gameplay/performance ceiling, not an ecological claim
  const headcount = (maxHominids * food) / (halfSaturation + food);
  return Math.max(0, Math.round(headcount));
}

/**
 * Every real species id this project's hominid rung ever spawns.
 * Centralized here (rather than scattering `speciesId === "..."` string
 * literals across `genesis.ts`/`genesisTranslation.ts`/tests) because
 * there are now genuinely two templates (see `colonizeHominids`'s own
 * comment for why) and every "is this a real surviving hominid" check
 * elsewhere needs to recognize both.
 */
export const HOMINID_SPECIES_IDS: ReadonlySet<string> = new Set(["hominid_forager", "hominid_hunter"]);
export function isHominidAnimal(a: { readonly spec: { readonly speciesId: string } }): boolean {
  return HOMINID_SPECIES_IDS.has(a.spec.speciesId);
}

/**
 * Epoch 3B entry: a real generalist-omnivore forager population, split
 * across two real behavioral niches -- `DEFAULT_SPECIES.hominid_forager`
 * and `DEFAULT_SPECIES.hominid_hunter` (`src/ecology/animals.ts`), both
 * derivations of this project's existing `omnivore_forager` template
 * (diet "omnivore", huntingSkill 0.65 -- between the base herbivores'
 * 0.1 and the predator's 0.95, genuinely between them on the same real
 * continuum, not an invented new stat) differing only in `huntingSkill`,
 * nudged +-0.15 along that same continuum (see that file's comment for
 * the full rationale). Which niche a given individual gets is NOT a coin
 * flip: it's read directly from the real local plant-vs-prey biomass
 * dominance at its own spawn cell (see the spawn loop below) -- the same
 * kind of already-computed, per-cell real signal `leafByCell` already
 * uses to decide *where* hominids settle at all, just applied to *which
 * template* each one gets too. These individuals run through the exact
 * same `stepAnimalWorld`/foraging-and-predation physics as every other
 * animal already in this world (no new game logic needed) -- they really
 * forage real foliage, really get hunted by the real predators already
 * here, and really compete for real food, which is the concrete sense in
 * which this step legitimately functions ecologically, not a narrated
 * placeholder for "then apes happened."
 */
export function colonizeHominids(gen: GenesisWorldState): number {
  if (gen.hominidsColonized) return 0;
  gen.hominidsColonized = true;
  const { world, config } = gen;
  const sub = world.substrate;
  const aw = world.animalWorld;
  const rng = createRng(config.seed).child("genesis-hominid");

  let totalLeafBiomass = 0;
  const leafByCell = new Float64Array(sub.size);
  for (const pl of aw.plantWorld.plants) {
    if (pl.alive) {
      leafByCell[pl.cellIdx] = leafByCell[pl.cellIdx]! + pl.leavesCarb + pl.leavesProt;
      totalLeafBiomass += pl.leavesCarb + pl.leavesProt;
    }
  }
  // Per-cell, not just the world-total `totalPreyBiomass` below: grounds
  // each spawned individual's own real local niche (see the species
  // assignment in the spawn loop), the same way `leafByCell` already
  // grounds *where* hominids settle at all.
  let totalPreyBiomass = 0;
  const preyByCell = new Float64Array(sub.size);
  for (const a of aw.animals) {
    if (a.alive && a.spec.diet === "herbivore") {
      preyByCell[a.cellIdx] = preyByCell[a.cellIdx]! + a.bodyProt + a.bodyLipid;
      totalPreyBiomass += a.bodyProt + a.bodyLipid;
    }
  }

  const greenCells: number[] = [];
  const allDryCells: number[] = [];
  for (let i = 0; i < sub.size; i++) {
    if (sub.h2oSoil[i]! >= 15.5) continue;
    allDryCells.push(i);
    if (leafByCell[i]! > 0.12) greenCells.push(i);
  }
  const foragePool = greenCells.length > 0 ? greenCells : allDryCells;

  const derivedCount = deriveHominidCountFromBiomass(totalLeafBiomass, totalPreyBiomass);
  const hominidCount = config.hominidCount === "auto" ? derivedCount : config.hominidCount;

  const spawned = [];
  for (let i = 0; i < hominidCount; i++) {
    const ci = foragePool[rng.nextInt(0, foragePool.length - 1)]!;
    // Real per-individual niche split, grounded in which food source
    // actually dominates at THIS spawn's own cell (not a coin flip, and
    // not the world-wide totals above, which would make every individual
    // in a run share one undifferentiated label): a cell where real
    // local huntable prey biomass exceeds real local plant biomass gets
    // a hunting-leaning forager; otherwise (plant dominance, or a tie --
    // including the degenerate all-dry/all-zero fallback case) gets a
    // foraging-leaning one. See `DEFAULT_SPECIES.hominid_forager`/
    // `hominid_hunter` in `animals.ts` for what the two templates are and
    // why they differ only in `huntingSkill`.
    const species = preyByCell[ci]! > leafByCell[ci]! ? DEFAULT_SPECIES.hominid_hunter! : DEFAULT_SPECIES.hominid_forager!;
    spawned.push(spawnAnimalInCell(aw, species, ci, 1.0));
  }

  addColonistMassToLedger(world, computeAnimalAndCarcassTotals(spawned, []));
  return spawned.length;
}

/** Epoch 4 entry: founding human band arrives on the most fertile, watered, sheltered valley terrace. */
export function colonizeHumans(gen: GenesisWorldState): number {
  if (gen.humansColonized) return 0;
  gen.humansColonized = true;
  const { geology: geo, world, config } = gen;
  const sub = world.substrate;
  const { width, height } = sub.config;

  const leafByCell = new Float64Array(sub.size);
  for (const pl of world.animalWorld.plantWorld.plants) {
    if (pl.alive) leafByCell[pl.cellIdx] = leafByCell[pl.cellIdx]! + pl.leavesCarb + pl.leavesProt;
  }

  // NEW (not part of the drive-web-w1 port): real surviving Epoch 3B
  // generalist-omnivore ("hominid") positions, so the founding terrace
  // search can be biased toward where they actually are -- "humans arise
  // where the hominids were" as a real, computed fact, not an
  // independent terrain search that happens to run after colonizeHominids
  // without ever looking at its real output. A world where the hominid
  // rung went fully extinct (a real, honest possibility -- see
  // `evaluateEpochGate`'s E3B_HOMINID comment) degrades gracefully here:
  // `hominidCells` is empty, every cell's bonus is 0, and site selection
  // falls back exactly to the pre-existing geology/fertility scoring.
  // Precomputed once by splatting each real survivor's 5x5 window onto a
  // density grid (O(survivors) work), rather than scanning a 5x5 window
  // around every candidate cell in the scoring loop below (O(cells) work,
  // survivors << cells) -- the per-cell lookup is then a single O(1)
  // array read. Mathematically identical count (distance(a,b) <= 2 iff
  // distance(b,a) <= 2), just computed from the cheaper side.
  const hominidNearbyGrid = new Int32Array(sub.size);
  const survivors = [];
  for (const a of world.animalWorld.animals) {
    if (a.alive && isHominidAnimal(a)) {
      survivors.push(a);
      const sx = a.cellIdx % width;
      const sy = Math.floor(a.cellIdx / width);
      for (let ddy = -2; ddy <= 2; ddy++) {
        const ny2 = sy + ddy;
        if (ny2 < 0 || ny2 >= height) continue;
        for (let ddx = -2; ddx <= 2; ddx++) {
          const nx2 = sx + ddx;
          if (nx2 < 0 || nx2 >= width) continue;
          hominidNearbyGrid[ny2 * width + nx2]! += 1;
        }
      }
    }
  }

  // Score every non-submerged, non-extreme cell for founding valley suitability
  let bestCell = Math.floor((height / 2) * width + width / 2);
  let bestScore = -Infinity;
  for (let y = 1; y < Math.max(2, height - 1); y++) {
    for (let x = 1; x < Math.max(2, width - 1); x++) {
      const idx = y * width + x;
      const water = sub.h2oSoil[idx]!;
      if (water >= 14.0 || water < 5.5) continue;
      const temp = sub.temperatureC[idx]! + world.animalWorld.temperatureOffsetC;
      if (temp < 2) continue;
      const sed = geo.sediment[idx]!;
      const leaf = leafByCell[idx]!;
      // Bonus if adjacent to a river/water cell for drinking & emergent bridge-building!
      let nearWater = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nIdx = (y + dy) * width + (x + dx);
        if (sub.h2oSoil[nIdx]! >= 11.1 || geo.waterFlux[nIdx]! >= 1.2) nearWater = 1.2;
      }
      // Real count of surviving hominids within a 5x5 window (a stated,
      // explicit search radius, not derived from anything further) --
      // weighted comparably to the existing sediment/leaf terms below,
      // not dominating them: this nudges site choice toward real
      // hominid presence without overriding real terrain quality.
      const hominidNearby = hominidNearbyGrid[idx]!;
      const mildness = 1 - Math.min(1, Math.abs(temp - 16) / 22);
      const score =
        leaf * 2.5 +
        sed * 14 +
        nearWater +
        mildness * 1.4 +
        hominidNearby * 2.0 -
        Math.max(0, geo.tectonicStress[idx]!) * 0.8;
      if (score > bestScore) {
        bestScore = score;
        bestCell = idx;
      }
    }
  }

  gen.foundingCell = bestCell;
  const fx = bestCell % width;
  const fy = Math.floor(bestCell / width);

  // Place band members on the founding terrace and immediate dry neighbors
  const terraceCells: number[] = [bestCell];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]] as const) {
    const nx = fx + dx;
    const ny = fy + dy;
    if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
      const ni = ny * width + nx;
      if (sub.h2oSoil[ni]! < 14.0) terraceCells.push(ni);
    }
  }

  // NEW (not part of the drive-web-w1 port): each founder's `dependents`
  // and `initialLipidScale` are drawn from a REAL surviving hominid's own
  // physiological state, cycling through survivors if there are more
  // founders than survivors (or fewer) -- founders genuinely continue
  // real accumulated hominid body condition into human physiology,
  // rather than every band always starting from identical authored
  // defaults regardless of how the previous epoch actually went.
  //
  // `initialSkill` ALSO now has a real per-individual hominid analog:
  // `AnimalEntity.actionCounts.HUNT_PREY` is a genuine lifetime count of
  // hunting bouts, already computed by real stepAnimalWorld physics for
  // every individual (no new simulated mechanic needed). A real 30-seed
  // measurement of survivors' HUNT_PREY counts at the E3B->E4 transition
  // found a heavily right-skewed real distribution: median 0 (most
  // generalist-omnivore survivors forage/graze their whole life and
  // never hunt at all) with a long tail up to 86 for individuals who
  // genuinely settled into a hunting-heavy niche. Mapped onto
  // `initialSkill` with the same saturating-conversion shape used
  // elsewhere in this file (`deriveWildlifeCountsFromBiomass`,
  // `deriveHominidCountFromBiomass`): `boost = (ceilingDelta * huntCount)
  // / (20 + huntCount)`, so a survivor who never hunted keeps the
  // authored baseline (`initialSkill` stays whatever `config.profiles`
  // says, i.e. 0.35 by default) and heavy hunters asymptotically
  // approach, but never exceed, `baseline + ceilingDelta`. Since the
  // hominid rung's two real niche species (see `colonizeHominids`) now
  // have genuinely different `huntingSkill` constants (`hominid_forager`
  // 0.5, `hominid_hunter` 0.8), `ceilingDelta` is computed per-survivor
  // from THEIR OWN species' real constant (`survivor.spec.huntingSkill -
  // baselineSkill`, floored at 0 so a species whose cap already sits at
  // or below the authored baseline simply shows no further growth),
  // rather than one hardcoded number for every survivor regardless of
  // which real niche they settled into: an experienced survivor's
  // founder approaches but doesn't exceed their own species' real adult
  // hunting capability, whichever niche that happens to be. `halfSaturation
  // = 20` is a stated convention chosen from that same real distribution
  // (mean 5.98; the bulk of nonzero counts cluster well below 20, so most
  // real hunters land meaningfully below the asymptote, not pinned
  // against it).
  //
  // `initialToolMastery` still has no real per-individual hominid
  // analog -- `AnimalEntity` has no tool-use action at all (see
  // `AnimalActionId`: foraging/grazing/hunting/fleeing/shelter-building/
  // moving/reproducing/resting, nothing tool-related) -- so it stays
  // exactly as authored in `config.profiles`. `obligateReproCost` and
  // `comfortTempC` likewise stay authored: both are species/profile-
  // level characteristics (a cost, a preference), not something that
  // accrues through an individual's lifetime actions the way hunting
  // experience or body condition do, and `AnimalEntity` has no field
  // that would honestly ground either one. Only fields with a genuine,
  // measured hominid counterpart are overridden, and only when at least
  // one real survivor exists.
  //
  // NEW: band SIZE is now also real where real survivors exist, rather
  // than always exactly `config.profiles.length` regardless of how the
  // hominid rung actually went. A real 40-seed measurement on the
  // default 30x30 config found survivor counts ranging 0-6 (mean 3.0,
  // 17.5% of seeds landing on exactly 1 survivor, one seed fully extinct)
  // -- i.e. the previous fixed-8 band size was never influenced by this
  // epoch's real outcome at all. `Math.max(2, survivors.length)` is a
  // stated convention floor, not a derived ecological fact: a band of
  // exactly one founder can't reproduce under this project's two-sex
  // design, so one real survivor still founds a minimally viable
  // two-person band (the second slot cycles back to the same survivor's
  // own state via the `% survivors.length` below). No explicit ceiling
  // is applied -- `config.profiles` (the authored-template palette,
  // 8 entries) and `terraceCells` are both cycled with modulo below, so
  // a band larger than either is handled correctly, and the real ceiling
  // in practice comes from `deriveHominidCountFromBiomass`'s own
  // `maxHominids`. When no real survivors exist (hominid rung extinct,
  // or `hominidCount: 0`), band size falls back exactly to
  // `config.profiles.length`, unchanged from before.
  const bandSize = survivors.length > 0 ? Math.max(2, survivors.length) : config.profiles.length;
  const spawned = [];
  for (let i = 0; i < bandSize; i++) {
    const prof = config.profiles[i % config.profiles.length]!;
    const ci = terraceCells[i % terraceCells.length]!;
    const stagger = i / Math.max(1, bandSize);
    let founderProfile = prof;
    if (survivors.length > 0) {
      const survivor = survivors[i % survivors.length]!;
      const referenceLipid = survivor.spec.targetMass * survivor.spec.targetFatRatio;
      const lipidScale =
        referenceLipid > 0 ? Math.min(2.0, Math.max(0.3, survivor.bodyLipid / referenceLipid)) : 1.0;
      const huntCount = survivor.actionCounts.HUNT_PREY;
      const baselineSkill = prof.initialSkill ?? 0.35;
      const ceilingDelta = Math.max(0, survivor.spec.huntingSkill - baselineSkill);
      const huntExperienceBoost = (ceilingDelta * huntCount) / (20 + huntCount);
      const initialSkill = Math.min(1.4, baselineSkill + huntExperienceBoost);
      founderProfile = { ...prof, dependents: survivor.dependents, initialLipidScale: lipidScale, initialSkill };
    }
    spawned.push(spawnHumanoidInCell(world, founderProfile, ci, stagger));
  }

  addColonistMassToLedger(world, computeHumanoidTotals(spawned));
  return spawned.length;
}

/**
 * Advances the genesis simulation by `steps` ticks inside the active epoch.
 * When `autoAdvance` is true, automatically transitions E0 -> E1 -> E2 -> E3 -> E4
 * once each geologic/ecological epoch completes its step budget.
 */
/**
 * Living geology after E0: slow plate-wave uplift/rift every tick, frequent
 * hydrology (erosion, deposition, landslides), and deterministic periodic
 * orogeny / rift / monsoon pulses. All paths conserve rock + 6 pools.
 */
function stepLivingGeology(gen: GenesisWorldState): void {
  const act = gen.geologyActivity;
  if (act <= 0) return;
  const { geology, world } = gen;
  const t = world.substrate.tick;
  stepTectonics(geology, world.substrate, 1, 0.14 * act);
  if (t % 3 === 0) stepHydrology(geology, world.substrate, 1, act);
  const period = Math.max(20, Math.round(70 / act));
  if (t > 0 && t % period === 0) {
    const kinds: GeologicEventKind[] = ["uplift", "erosion_surge", "subsidence"];
    triggerGeologicEvent(geology, world.substrate, kinds[Math.floor(t / period) % 3]!);
  }
}

export interface EpochGateStatus {
  readonly ready: boolean;
  readonly reason: string;
}

/**
 * Evaluates whether the world has *earned* the transition out of `gen.epoch` based on
 * real ecological/physical state (not bare tick counters). Minimum step counts act only
 * as a maturation floor after conditions are met.
 */
export function evaluateEpochGate(gen: GenesisWorldState): EpochGateStatus {
  const { config, geology, world, functionalWeb } = gen;
  const sub = world.substrate;

  if (gen.epoch === "E0_TECTONICS") {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < sub.size; i++) {
      const e = geology.elevation[i]!;
      if (e < lo) lo = e;
      if (e > hi) hi = e;
    }
    const ok = gen.epochTick >= config.tectonicSteps && hi - lo > 0.25;
    return { ready: ok, reason: ok ? "tectonic relief ready" : "waiting for relief > 0.25" };
  }

  if (gen.epoch === "E1_HYDROLOGY") {
    let sedSum = 0;
    for (let i = 0; i < sub.size; i++) sedSum += geology.sediment[i]!;
    const ok = gen.epochTick >= config.hydrologySteps && sedSum > 0.01;
    return { ready: ok, reason: ok ? "weathering & rivers ready" : "waiting for weathered sediment" };
  }

  if (gen.epoch === "E1B_MICROBIAL") {
    const g = computeGuildTotals(functionalWeb);
    const ok =
      gen.epochTick >= config.microbialSteps &&
      g.decomposer > 0 &&
      (g.photoMat > 0 || g.nFixer > 0 || g.chemo > 0);
    return { ready: ok, reason: ok ? "microbial loop active" : "waiting for active microbial loop" };
  }

  if (gen.epoch === "E2_FLORA") {
    const alivePlants = world.animalWorld.plantWorld.plants.filter((p) => p.alive).length;
    const ok = gen.epochTick >= config.floraSteps && alivePlants > 0;
    return { ready: ok, reason: ok ? "flora base established" : "waiting for living land plants" };
  }

  if (gen.epoch === "E3_WILDLIFE") {
    const alivePlants = world.animalWorld.plantWorld.plants.filter((p) => p.alive).length;
    const aliveAnimals = world.animalWorld.animals.filter((a) => a.alive).length;
    const g = computeGuildTotals(functionalWeb);
    let meanO2 = 0;
    for (let i = 0; i < sub.size; i++) meanO2 += sub.o2[i]!;
    meanO2 /= Math.max(1, sub.size);
    const ok =
      gen.epochTick >= config.wildlifeSteps &&
      alivePlants > 0 &&
      aliveAnimals > 0 &&
      g.decomposer > 0 &&
      meanO2 > 1.0;
    return {
      ready: ok,
      reason: ok
        ? "web sustains generalist foragers"
        : "waiting for plants, wildlife, decomposers & Exhaust (X) > 1.0",
    };
  }

  if (gen.epoch === "E3B_HOMINID") {
    // Deliberately NOT gated on a surviving forager population: an early,
    // newly-arrived generalist-omnivore cohort competing against an
    // already-established predator population can genuinely go extinct
    // within this epoch's own step budget -- caught by direct
    // measurement (`runGenesisToFounding` on a small test config never
    // reached E4_HUMANITY; a bounded real run confirmed aliveHominids hit
    // 0 and stayed there). That's a real, honest ecological outcome, not
    // a bug, but gating progression on "stay alive" would mean a real
    // local extinction stalls the whole simulation forever. Duration
    // alone, like E0/E1's gates, keeps this epoch's real effects (real
    // foraging/predation ticks genuinely happened) without that risk.
    const ok = gen.epochTick >= config.hominidSteps;
    return { ready: ok, reason: ok ? "generalist-forager epoch complete" : "waiting for epoch duration" };
  }

  return { ready: false, reason: "final epoch" };
}

export function stepGenesis(
  gen: GenesisWorldState,
  steps = 1,
  autoAdvance = true,
): void {
  const { geology, world } = gen;

  for (let k = 0; k < steps; k++) {
    if (gen.epoch !== "E0_TECTONICS" && gen.epoch !== "E1_HYDROLOGY") {
      stepLivingGeology(gen);
      if (gen.functionalWeb.initialized) stepFunctionalWeb(gen.functionalWeb, world.substrate);
    }
    if (gen.epoch === "E0_TECTONICS") {
      stepTectonics(geology, world.substrate, 1);
      gen.epochTick += 1;
      if (autoAdvance && evaluateEpochGate(gen).ready) {
        gen.epoch = "E1_HYDROLOGY";
        gen.epochTick = 0;
      }
    } else if (gen.epoch === "E1_HYDROLOGY") {
      stepHydrology(geology, world.substrate, 1);
      gen.epochTick += 1;
      if (autoAdvance && evaluateEpochGate(gen).ready) {
        gen.epoch = "E1B_MICROBIAL";
        gen.epochTick = 0;
        colonizeMicrobialMats(gen);
      }
    } else if (gen.epoch === "E1B_MICROBIAL") {
      if (!gen.microbesColonized) colonizeMicrobialMats(gen);
      stepPlantWorld(world.animalWorld.plantWorld);
      if (gen.epochTick % 4 === 3) stepHydrology(geology, world.substrate, 1);
      gen.epochTick += 1;
      if (autoAdvance && evaluateEpochGate(gen).ready) {
        gen.epoch = "E2_FLORA";
        gen.epochTick = 0;
        colonizePioneerFlora(gen);
      }
    } else if (gen.epoch === "E2_FLORA") {
      if (!gen.floraColonized) colonizePioneerFlora(gen);
      stepPlantWorld(world.animalWorld.plantWorld);
      if (gen.epochTick % 6 === 5) stepHydrology(geology, world.substrate, 1);
      gen.epochTick += 1;
      if (autoAdvance && evaluateEpochGate(gen).ready) {
        gen.epoch = "E3_WILDLIFE";
        gen.epochTick = 0;
        colonizeWildlife(gen);
      }
    } else if (gen.epoch === "E3_WILDLIFE") {
      if (!gen.wildlifeColonized) colonizeWildlife(gen);
      stepAnimalWorld(world.animalWorld);
      if (gen.epochTick % 8 === 7) stepHydrology(geology, world.substrate, 1);
      gen.epochTick += 1;
      if (autoAdvance && evaluateEpochGate(gen).ready) {
        gen.epoch = "E3B_HOMINID";
        gen.epochTick = 0;
        colonizeHominids(gen);
      }
    } else if (gen.epoch === "E3B_HOMINID") {
      if (!gen.hominidsColonized) colonizeHominids(gen);
      // Same real animal-world physics as E3_WILDLIFE -- hominids forage,
      // get hunted, and compete through the identical `stepAnimalWorld`
      // call, not a separate code path.
      stepAnimalWorld(world.animalWorld);
      if (gen.epochTick % 8 === 7) stepHydrology(geology, world.substrate, 1);
      gen.epochTick += 1;
      if (autoAdvance && evaluateEpochGate(gen).ready) {
        gen.epoch = "E4_HUMANITY";
        gen.epochTick = 0;
        colonizeHumans(gen);
      }
    } else {
      if (!gen.humansColonized) colonizeHumans(gen);
      stepHumanoidWorld(world);

      // Component-by-component physical construction driven by NPC BUILD_SHELTER / PRESERVE_FOOD actions
      const { width } = world.substrate.config;
      for (const npc of world.npcs) {
        if (!npc.alive) continue;
        if (npc.lastAction === "BUILD_SHELTER" || npc.lastAction === "PRESERVE_FOOD") {
          const hx = npc.cellIdx % width;
          const hy = Math.floor(npc.cellIdx / width);
          let nearbyPreds = 0;
          for (const a of world.animalWorld.animals) {
            if (!a.alive || !a.spec.isPredator) continue;
            const dist = Math.abs((a.cellIdx % width) - hx) + Math.abs(Math.floor(a.cellIdx / width) - hy);
            if (dist <= 4) nearbyPreds++;
          }
          const receipt = buildOneComponentAtCell(gen.structures, npc, geology, world.animalWorld, nearbyPreds);
          if (receipt) {
            npc.knot = recordEvent(npc.knot, {
              at: world.substrate.tick,
              kind: "component-placed",
              participants: [npc.id],
              detail: {
                cellIdx: receipt.cellIdx,
                kind: receipt.kind,
                material: receipt.material,
                roofStyle: receipt.roofStyle,
                totalComponents: receipt.totalComponents,
              },
            });
            gen.recentPlacements.push(receipt);
            if (gen.recentPlacements.length > 36) gen.recentPlacements.shift();
          }
        }
        // Physical structure on the NPC's tile determines actual thermal/shade/predator protection
        const site = gen.structures.get(npc.cellIdx);
        if (site && site.components.length > 0) {
          const tempC = world.substrate.temperatureC[npc.cellIdx]! + world.animalWorld.temperatureOffsetC;
          const phys = evaluateStructurePhysics(site, tempC);
          npc.shelterLevel = Math.max(0.08, Math.min(0.95, phys.effectiveShelter));
        } else {
          npc.shelterLevel = Math.min(npc.shelterLevel, 0.14);
        }
      }

      decayAbandonedStructures(gen.structures, geology, world.substrate, world.substrate.tick);
      if (gen.epochTick % 12 === 11) stepHydrology(geology, world.substrate, 1);
      gen.epochTick += 1;
    }
    // Physical rule: land/water can shift under living geology; strand-relocate anyone caught on water.
    for (const an of world.animalWorld.animals) {
      if (an.alive && !isLandCell(world.substrate, an.cellIdx)) (an as { cellIdx: number }).cellIdx = nearestLandCell(world.substrate, an.cellIdx);
    }
    for (const n of world.npcs) {
      if (n.alive && !isLandCell(world.substrate, n.cellIdx)) (n as { cellIdx: number }).cellIdx = nearestLandCell(world.substrate, n.cellIdx);
    }
  }
}

/** Deterministically fast-forwards a GenesisWorldState to the beginning of `targetEpoch`. */
export function advanceToEpoch(gen: GenesisWorldState, targetEpoch: GenesisEpoch): void {
  const targetIdx = EPOCH_ORDER.indexOf(targetEpoch);
  while (EPOCH_ORDER.indexOf(gen.epoch) < targetIdx) {
    stepGenesis(gen, 1, true);
  }
  // Ensure entry colonization has fired if jumping directly to E2/E3/E4
  if (gen.epoch === "E1B_MICROBIAL" && !gen.microbesColonized) colonizeMicrobialMats(gen);
  if (gen.epoch === "E2_FLORA" && !gen.floraColonized) colonizePioneerFlora(gen);
  if (gen.epoch === "E3_WILDLIFE" && !gen.wildlifeColonized) colonizeWildlife(gen);
  if (gen.epoch === "E3B_HOMINID" && !gen.hominidsColonized) colonizeHominids(gen);
  if (gen.epoch === "E4_HUMANITY" && !gen.humansColonized) colonizeHumans(gen);
}

/** Audits exact crustal rock mass + all 6 chemical/energy pools across geology, structures, flora, wildlife & humans. */
export function auditGenesisConservation(
  gen: GenesisWorldState,
  tolerance = 1e-9,
): GeologyAudit {
  const plants = computePlantTotals(gen.world.animalWorld.plantWorld.plants);
  const animals = computeAnimalAndCarcassTotals(gen.world.animalWorld.animals, gen.world.animalWorld.carcasses);
  const humans = computeHumanoidTotals(gen.world.npcs);
  const structTotals = computeStructureTotals(gen.structures);
  const fwTotals = computeFunctionalWebTotals(gen.functionalWeb);
  const allBioAndStruct = sumElementalTotals(
    sumElementalTotals(sumElementalTotals(plants, animals), sumElementalTotals(humans, fwTotals)),
    structTotals.elemental,
  );
  return auditGeologyConservation(gen.geology, gen.world.substrate, allBioAndStruct, tolerance, structTotals.rockMass);
}
