/**
 * PROVENANCE: verbatim-logic port from the same source workspace as
 * `@ecology/driveWeb.ts`/`@ecology/substrate.ts`/`@ecology/geology.ts`/
 * `@ecology/plants.ts` (see those files' headers) -- `animals.ts`,
 * `exegesis-unified`, branch `drive-web-w1`, commit `79f35e4`. Fourth
 * module of the `drive-web-w1` world-genesis chain being ported per
 * `docs/design/drive-web-world-integration-plan.md` (option C). Same
 * `./drives` -> `./driveWeb` import-path fix as `plants.ts` (no logic
 * change, this project's existing name for the same engine).
 *
 * Original header follows, unchanged:
 *
 * Phase W2 — 7-Drive Conserved Animal Web & Multi-Nutrient Food Web.
 *
 * Runs directly on top of Phase W1's conserved 6-pool substrate and 5-drive
 * plant world (`plants.ts`, `substrate.ts`, `drives.ts`).
 *
 * Seven coupled drives (`A1`–`A7`) evaluated by the exact same `evaluateDriveWeb`
 * engine:
 *   - A1_ENERGY_CARB   : short-term caloric fuel
 *   - A2_PROTEIN       : structural/repair nitrogen-bearing pool (lean protein
 *                        without lipid triggers "rabbit starvation" penalty)
 *   - A3_LIPID         : dense fat/essential lipid reserve (buffers cold,
 *                        gestation, and lean-protein metabolism)
 *   - A4_HYDRATION     : internal water balance (tethers range to wet cells)
 *   - A5_SAFETY_THERMAL: single axis spanning acute predator/cold threat
 *                        (vigilance/flight) -> surplus mild exposure (shelter/comfort)
 *   - A6_REPRODUCTION  : fertility & obligate-cost-scaled reproduction drive
 *   - A7_KIN_OFFSPRING : dependent care pressure amplifying lipid/protein/safety
 *
 * Exact elemental conservation (`C, N, P, H2O, O2-redox, Energy < 1e-9`) across
 * Substrate + Plants + Animals + Fresh Carcasses (with temperature-dependent
 * spoilage into substrate DOM). Strictly deterministic: zero Math.random, zero
 * runtime probability rolls.
 */

import { createRng } from "@core/rng";
import {
  clamp01,
  evaluateDriveWeb,
  type DriveWebConfig,
  type DriveWebResult,
} from "./driveWeb";
import {
  computePlantTotals,
  createPlantWorld,
  stepPlantWorld,
  type PlantEntity,
  type PlantWorldConfig,
  type PlantWorldState,
} from "./plants";
import {
  STOICHIOMETRY,
  auditSubstrateConservation,
  computeSubstrateTotals,
  thermalFactor,
  type ConservationAudit,
  type ElementalTotals,
  type SubstrateState,
  isLandCell,
  nearestLandCell,
} from "./substrate";

export type AnimalDriveId =
  | "A1_ENERGY_CARB"
  | "A2_PROTEIN"
  | "A3_LIPID"
  | "A4_HYDRATION"
  | "A5_SAFETY_THERMAL"
  | "A6_REPRODUCTION"
  | "A7_KIN_OFFSPRING";

export type AnimalDiet = "herbivore" | "omnivore" | "carnivore";

export type AnimalActionId =
  | "GRAZE_FOLIAGE"
  | "FORAGE_SEEDS"
  | "SCAVENGE_CARCASS"
  | "HUNT_PREY"
  | "DRINK"
  | "FLEE_HIDE"
  | "BUILD_SHELTER"
  | "MOVE"
  | "REPRODUCE"
  | "REST";

export const DEFAULT_ANIMAL_DRIVE_WEB: DriveWebConfig<AnimalDriveId> = {
  axes: [
    { id: "A1_ENERGY_CARB", weight: 1.15, power: 1.5, epsilon: 0.12, surplusSlope: 0.2, acuteThreshold: 0.35 },
    { id: "A2_PROTEIN", weight: 1.05, power: 1.4, epsilon: 0.14, surplusSlope: 0.15, acuteThreshold: 0.35 },
    { id: "A3_LIPID", weight: 1.25, power: 1.75, epsilon: 0.1, surplusSlope: 0.22, acuteThreshold: 0.35 },
    { id: "A4_HYDRATION", weight: 1.45, power: 1.85, epsilon: 0.1, surplusSlope: 0.1, acuteThreshold: 0.35 },
    { id: "A5_SAFETY_THERMAL", weight: 1.55, power: 1.9, epsilon: 0.09, surplusSlope: 0.45, acuteThreshold: 0.42 },
    { id: "A6_REPRODUCTION", weight: 0.9, power: 1.2, epsilon: 0.2, surplusSlope: 0.25, acuteThreshold: 0.45 },
    { id: "A7_KIN_OFFSPRING", weight: 1.1, power: 1.4, epsilon: 0.15, surplusSlope: 0.15, acuteThreshold: 0.4 },
  ],
  couplings: [
    // Acute safety/threat overrides reproduction
    { from: "A5_SAFETY_THERMAL", to: "A6_REPRODUCTION", strength: -0.45 },
    // Acute dehydration suppresses reproduction
    { from: "A4_HYDRATION", to: "A6_REPRODUCTION", strength: -0.5 },
    // Acute energy/lipid starvation suppresses reproduction
    { from: "A1_ENERGY_CARB", to: "A6_REPRODUCTION", strength: -0.35 },
    { from: "A3_LIPID", to: "A6_REPRODUCTION", strength: -0.4 },
    // Dependent offspring pressure amplifies lipid, protein, and safety/shelter drives
    { from: "A7_KIN_OFFSPRING", to: "A3_LIPID", strength: 0.3 },
    { from: "A7_KIN_OFFSPRING", to: "A2_PROTEIN", strength: 0.25 },
    { from: "A7_KIN_OFFSPRING", to: "A5_SAFETY_THERMAL", strength: 0.25 },
  ],
};

export interface CarcassEntity {
  readonly id: number;
  readonly cellIdx: number;
  readonly sourceSizeClass: "small" | "large";
  carb: number;
  prot: number;
  lipid: number;
  /** Decreases toward 0 as spoilage converts fresh meat/fat into DOM. */
  freshness: number;
}

export interface AnimalSpeciesSpec {
  readonly speciesId: string;
  readonly diet: AnimalDiet;
  /** Nominal adult structural mass (bodyProt + 2*bodyLipid target). */
  readonly targetMass: number;
  /** Target body lipid-to-protein ratio (large game naturally carries richer fat reserves). */
  readonly targetFatRatio: number;
  /** Preferred ambient temperature (Celsius) for minimal thermal cost. */
  readonly comfortTempC: number;
  /** Obligate parental biomass cost required to reproduce (supports sex/strategy asymmetry). */
  readonly obligateReproCost: number;
  /** Digestive assimilation efficiency in (0, 1]; remainder returns to DOM. */
  readonly assimilationEfficiency: number;
  /** Relative pursuit/handling skill in [0.1, 1.5]. */
  readonly huntingSkill: number;
  /** Whether this species counts as a predation threat to smaller non-carnivores. */
  readonly isPredator: boolean;
  /** Size class tag for carcass accounting & prey classification. */
  readonly sizeClass: "small" | "large";
  /** Detection distance in meters before sprint begins (sight/smell, habitat-neutral baseline). */
  readonly detectionRangeM?: number;
  /** Sprint top speed in m/s (e.g. PMC3971710 [V] cheetah mean peak 12.9-18.9 m/s). */
  readonly topSpeedMS?: number;
  /** Linear acceleration in m/s^2 (PMC3971710 [V] cheetah up to 7.5 m/s^2; heavier mammals lower). */
  readonly accelMS2?: number;
  /** Sprint endurance / stamina in seconds before fatigue forces slowdown. */
  readonly staminaSec?: number;
  /** Distance in meters to reach effective escape/cover when fleeing. */
  readonly escapeDistM?: number;
}

/** Real-time duration (in days) of each action bout — prevents hidden per-step action rates. */
export const ACTION_DURATION_DAYS: Readonly<Record<AnimalActionId, number>> = {
  GRAZE_FOLIAGE: 2.0 / 24, // 2 h grazing bout
  FORAGE_SEEDS: 1.5 / 24, // 1.5 h seed foraging bout
  SCAVENGE_CARCASS: 1.0 / 24, // 1 h carcass feeding bout
  HUNT_PREY: 0.5 / 24, // 30 min stalk + <60 s sprint chase (PMC3971710 [V])
  DRINK: 0.25 / 24, // 15 min drinking bout
  FLEE_HIDE: 0.5 / 24, // 30 min evasion / hiding bout
  BUILD_SHELTER: 3.0 / 24, // 3 h shelter building bout
  MOVE: 1.0 / 24, // 1 h travel bout
  REPRODUCE: 4.0 / 24, // 4 h reproductive bout
  REST: 4.0 / 24, // 4 h rest/sleep bout
};

export const DEFAULT_SPECIES: Readonly<Record<string, AnimalSpeciesSpec>> = {
  small_herbivore: {
    speciesId: "small_herbivore",
    diet: "herbivore",
    targetMass: 0.9,
    targetFatRatio: 0.08, // lean small game
    comfortTempC: 20,
    obligateReproCost: 0.35,
    assimilationEfficiency: 0.78,
    huntingSkill: 0.1,
    isPredator: false,
    sizeClass: "small",
    detectionRangeM: 45, // [T] open-grassland vigilance
    topSpeedMS: 14.5, // [T] hare/small-ungulate sprint range
    accelMS2: 5.5, // [T] high agility / low inertia
    staminaSec: 45, // [T] short-burst dodging prey
    escapeDistM: 180, // [T] distance to burrow/thicket
  },
  large_herbivore: {
    speciesId: "large_herbivore",
    diet: "herbivore",
    targetMass: 3.2,
    targetFatRatio: 0.28, // fatty large game (marrow & adipose)
    comfortTempC: 17,
    obligateReproCost: 1.1,
    assimilationEfficiency: 0.75,
    huntingSkill: 0.1,
    isPredator: false,
    sizeClass: "large",
    detectionRangeM: 65, // [T] tall-stance horizon vigilance
    topSpeedMS: 15.0, // [T] wildebeest/antelope sustained run
    accelMS2: 3.6, // [T] heavier inertia
    staminaSec: 120, // [T] long-endurance cursorial grazer
    escapeDistM: 320, // [T] open-plain escape distance
  },
  omnivore_forager: {
    speciesId: "omnivore_forager",
    diet: "omnivore",
    targetMass: 1.8,
    targetFatRatio: 0.2,
    comfortTempC: 21,
    obligateReproCost: 0.65,
    assimilationEfficiency: 0.82,
    huntingSkill: 0.65,
    isPredator: false,
    sizeClass: "large",
    detectionRangeM: 50, // [T]
    topSpeedMS: 11.5, // [T] generalist jog/sprint
    accelMS2: 3.8, // [T]
    staminaSec: 90, // [T]
    escapeDistM: 220, // [T]
  },
  // Two real behavioral niches within the same generalist-omnivore
  // physiology, for `genesis.ts`'s hominid rung (see `colonizeHominids`
  // there for how a given individual is assigned one or the other --
  // from the REAL local plant-vs-prey biomass dominance at its own spawn
  // cell, not a coin flip). Both are `omnivore_forager` with every field
  // identical EXCEPT `huntingSkill` -- the one field that actually
  // operationalizes "pursuit/handling specialization" on this species'
  // own already-established continuum (herbivores 0.1 -> omnivore_forager
  // 0.65 -> predator 0.95). Every other field (mass, fat ratio,
  // metabolism, comfort temperature, speed/stamina) has no principled
  // reason to differ between the two: they are the same physiology, just
  // behaviorally specialized by where they actually settled, so varying
  // those too would be exactly the kind of arbitrary, unmotivated stat
  // variation this split is meant to avoid. The +-0.15 nudge is a
  // stated, explicit convention (not derived from further data), chosen
  // so both variants sit clearly between the base generalist (0.65) and
  // the dedicated predator (0.95) without ever reaching or exceeding it
  // -- these remain generalists, not obligate carnivores, whichever way
  // they lean.
  hominid_forager: {
    speciesId: "hominid_forager",
    diet: "omnivore",
    targetMass: 1.8,
    targetFatRatio: 0.2,
    comfortTempC: 21,
    obligateReproCost: 0.65,
    assimilationEfficiency: 0.82,
    huntingSkill: 0.5,
    isPredator: false,
    sizeClass: "large",
    detectionRangeM: 50,
    topSpeedMS: 11.5,
    accelMS2: 3.8,
    staminaSec: 90,
    escapeDistM: 220,
  },
  hominid_hunter: {
    speciesId: "hominid_hunter",
    diet: "omnivore",
    targetMass: 1.8,
    targetFatRatio: 0.2,
    comfortTempC: 21,
    obligateReproCost: 0.65,
    assimilationEfficiency: 0.82,
    huntingSkill: 0.8,
    isPredator: false,
    sizeClass: "large",
    detectionRangeM: 50,
    topSpeedMS: 11.5,
    accelMS2: 3.8,
    staminaSec: 90,
    escapeDistM: 220,
  },
  predator: {
    speciesId: "predator",
    diet: "carnivore",
    targetMass: 2.2,
    targetFatRatio: 0.2,
    comfortTempC: 18,
    obligateReproCost: 0.85,
    assimilationEfficiency: 0.86,
    huntingSkill: 0.95,
    isPredator: true,
    sizeClass: "large",
    detectionRangeM: 55, // [T] stalking ambush trigger distance
    topSpeedMS: 16.0, // wolf/lion cursorial-ambush burst (56-64 km/h, wolf.org / nywolf.org [V])
    accelMS2: 4.8, // [T] heavier than cheetah (PMC3971710 [V] cheetah up to 7.5 m/s^2)
    staminaSec: 75, // [T] between lion (~25 s) and wolf endurance (minutes)
    escapeDistM: 250, // [T]
  },
};

export interface AnimalEntity {
  readonly id: number;
  readonly spec: AnimalSpeciesSpec;
  cellIdx: number;
  alive: boolean;
  age: number;
  /** Internal labile & structural conserved pools. */
  carbPool: number;
  protPool: number;
  lipidPool: number;
  waterPool: number;
  bodyProt: number;
  bodyLipid: number;
  /** Physical integrity in [0, 1] (reduced by predator injury or rabbit starvation). */
  health: number;
  /** Cumulative thermal insulation / den quality at current home range in [0, 1]. */
  shelterLevel: number;
  /** Number of dependent offspring currently relying on this individual. */
  dependents: number;
  /** Cumulative rabbit-starvation stress indicator (diagnostic). */
  proteinToxicityStress: number;
  /** Remaining duration (in days) of the currently running action bout. */
  actionTimerDays: number;
  /** Target cell for an in-progress MOVE bout. */
  activeTargetCell?: number | undefined;
  /** Most recent tick diagnostics. */
  lastAction: AnimalActionId;
  lastDrives: DriveWebResult<AnimalDriveId>;
  /** Lifetime action-bout histogram (incremented once per bout start, dt-invariant). */
  actionCounts: Record<AnimalActionId, number>;
  /** Cumulative real-time duration (in days) spent in each action (for daily time budgets). */
  actionDays: Record<AnimalActionId, number>;
  /** Exact cause of death recorded before convertAnimalToCarcass zeroes pools. */
  causeOfDeath?: "none" | "starvation" | "dehydration" | "injury_predation";
}

export interface AnimalPopulationSeed {
  readonly spec: AnimalSpeciesSpec;
  readonly count: number;
  /** Optional initial internal lipid pool multiplier (for T2 deficit tests). */
  readonly initialLipidScale?: number;
}

export interface AnimalWorldConfig {
  readonly plantWorld?: PlantWorldConfig;
  readonly driveWeb?: DriveWebConfig<AnimalDriveId>;
  readonly populations?: readonly AnimalPopulationSeed[];
  /** Base carcass spoilage rate per tick at optimal temperature (default 0.08). */
  readonly carcassSpoilageRate?: number;
  /** Optional ambient temperature offset in Celsius (e.g. -12 for cold comfort tests). */
  readonly temperatureOffsetC?: number;
  /** Allow deterministic animal reproduction (default true). */
  readonly allowReproduction?: boolean;
  /** Max living animals allowed in the world to keep runs bounded (default 120). */
  readonly maxAnimals?: number;
}

export interface AnimalWorldState {
  readonly plantWorld: PlantWorldState;
  readonly substrate: SubstrateState;
  readonly driveWeb: DriveWebConfig<AnimalDriveId>;
  readonly animals: AnimalEntity[];
  readonly carcasses: CarcassEntity[];
  nextAnimalId: number;
  nextCarcassId: number;
  readonly carcassSpoilageRate: number;
  readonly temperatureOffsetC: number;
  readonly allowReproduction: boolean;
  readonly maxAnimals: number;
  huntAttempts: number;
  huntKills: number;
}

function emptyActionCounts(): Record<AnimalActionId, number> {
  return {
    GRAZE_FOLIAGE: 0,
    FORAGE_SEEDS: 0,
    SCAVENGE_CARCASS: 0,
    HUNT_PREY: 0,
    DRINK: 0,
    FLEE_HIDE: 0,
    BUILD_SHELTER: 0,
    MOVE: 0,
    REPRODUCE: 0,
    REST: 0,
  };
}

export function animalTotalMass(a: AnimalEntity): number {
  return a.carbPool + a.protPool + a.bodyProt + (a.lipidPool + a.bodyLipid) * STOICHIOMETRY.C_PER_LIPID;
}

export function computeAnimalAndCarcassTotals(
  animals: readonly AnimalEntity[],
  carcasses: readonly CarcassEntity[],
): ElementalTotals {
  let c = 0;
  let n = 0;
  let p = 0;
  let h2o = 0;
  let oRedox = 0;
  let energy = 0;

  for (const a of animals) {
    if (!a.alive) continue;
    const carbU = a.carbPool;
    const protU = a.protPool + a.bodyProt;
    const lipidU = a.lipidPool + a.bodyLipid;
    const orgC =
      carbU * STOICHIOMETRY.C_PER_CARB +
      protU * STOICHIOMETRY.C_PER_PROT +
      lipidU * STOICHIOMETRY.C_PER_LIPID;
    const orgH2o =
      carbU * STOICHIOMETRY.H2O_PER_CARB +
      protU * STOICHIOMETRY.H2O_PER_PROT +
      lipidU * STOICHIOMETRY.H2O_PER_LIPID;
    const orgO2 =
      carbU * STOICHIOMETRY.O2_PER_CARB +
      protU * STOICHIOMETRY.O2_PER_PROT +
      lipidU * STOICHIOMETRY.O2_PER_LIPID;
    const orgE =
      carbU * STOICHIOMETRY.E_PER_CARB +
      protU * STOICHIOMETRY.E_PER_PROT +
      lipidU * STOICHIOMETRY.E_PER_LIPID;

    c += orgC;
    n += protU * STOICHIOMETRY.N_PER_PROT;
    p += protU * STOICHIOMETRY.P_PER_PROT;
    h2o += a.waterPool + orgH2o;
    oRedox -= orgO2;
    energy += orgE;
  }

  for (const car of carcasses) {
    const orgC =
      car.carb * STOICHIOMETRY.C_PER_CARB +
      car.prot * STOICHIOMETRY.C_PER_PROT +
      car.lipid * STOICHIOMETRY.C_PER_LIPID;
    const orgH2o =
      car.carb * STOICHIOMETRY.H2O_PER_CARB +
      car.prot * STOICHIOMETRY.H2O_PER_PROT +
      car.lipid * STOICHIOMETRY.H2O_PER_LIPID;
    const orgO2 =
      car.carb * STOICHIOMETRY.O2_PER_CARB +
      car.prot * STOICHIOMETRY.O2_PER_PROT +
      car.lipid * STOICHIOMETRY.O2_PER_LIPID;
    const orgE =
      car.carb * STOICHIOMETRY.E_PER_CARB +
      car.prot * STOICHIOMETRY.E_PER_PROT +
      car.lipid * STOICHIOMETRY.E_PER_LIPID;

    c += orgC;
    n += car.prot * STOICHIOMETRY.N_PER_PROT;
    p += car.prot * STOICHIOMETRY.P_PER_PROT;
    h2o += orgH2o;
    oRedox -= orgO2;
    energy += orgE;
  }

  return {
    totalC: c,
    totalN: n,
    totalP: p,
    totalH2o: h2o,
    totalORedox: oRedox,
    storedChemicalEnergy: energy,
  };
}

function addTotals(a: ElementalTotals, b: ElementalTotals): ElementalTotals {
  return {
    totalC: a.totalC + b.totalC,
    totalN: a.totalN + b.totalN,
    totalP: a.totalP + b.totalP,
    totalH2o: a.totalH2o + b.totalH2o,
    totalORedox: a.totalORedox + b.totalORedox,
    storedChemicalEnergy: a.storedChemicalEnergy + b.storedChemicalEnergy,
  };
}

function makeAnimal(
  id: number,
  spec: AnimalSpeciesSpec,
  cellIdx: number,
  driveWeb: DriveWebConfig<AnimalDriveId>,
  lipidScale = 1.0,
): AnimalEntity {
  const m = spec.targetMass;
  const bodyProt = m * 0.55;
  const bodyLipid = (m * spec.targetFatRatio * 0.5) / STOICHIOMETRY.C_PER_LIPID;
  const carbPool = m * 0.22;
  const protPool = m * 0.14;
  const lipidPool = ((m * spec.targetFatRatio * 0.45) / STOICHIOMETRY.C_PER_LIPID) * lipidScale;
  const waterPool = m * 0.85;

  const initMargins: Record<AnimalDriveId, number> = {
    A1_ENERGY_CARB: 0.7,
    A2_PROTEIN: 0.7,
    A3_LIPID: clamp01(0.7 * lipidScale),
    A4_HYDRATION: 0.8,
    A5_SAFETY_THERMAL: 0.8,
    A6_REPRODUCTION: 0.8,
    A7_KIN_OFFSPRING: 1.0,
  };

  return {
    id,
    spec,
    cellIdx,
    alive: true,
    age: 0,
    carbPool,
    protPool,
    lipidPool,
    waterPool,
    bodyProt,
    bodyLipid,
    health: 1.0,
    shelterLevel: 0,
    dependents: 0,
    proteinToxicityStress: 0,
    actionTimerDays: 0,
    lastAction: "REST",
    lastDrives: evaluateDriveWeb(driveWeb, initMargins),
    actionCounts: emptyActionCounts(),
    actionDays: emptyActionCounts(),
  };
}

/** Spawns a new living animal entity in `cellIdx` (used by Epoch 3 wildlife colonization). */
export function spawnAnimalInCell(
  world: AnimalWorldState,
  spec: AnimalSpeciesSpec,
  cellIdx: number,
  lipidScale = 1.0,
): AnimalEntity {
  const animal = makeAnimal(world.nextAnimalId++, spec, cellIdx, world.driveWeb, lipidScale);
  world.animals.push(animal);
  return animal;
}

export function createAnimalWorld(config: AnimalWorldConfig = {}): AnimalWorldState {
  const plantWorld = createPlantWorld(config.plantWorld);
  const substrate = plantWorld.substrate;
  const driveWeb = config.driveWeb ?? DEFAULT_ANIMAL_DRIVE_WEB;
  const rng = createRng(substrate.config.seed).child("drive-web-animals");

  const populations: readonly AnimalPopulationSeed[] = config.populations ?? [
    { spec: DEFAULT_SPECIES.small_herbivore!, count: 8 },
    { spec: DEFAULT_SPECIES.large_herbivore!, count: 4 },
    { spec: DEFAULT_SPECIES.predator!, count: 2 },
  ];

  const animals: AnimalEntity[] = [];
  let nextAnimalId = 1;
  for (const pop of populations) {
    for (let i = 0; i < pop.count; i++) {
      let cellIdx = rng.nextInt(0, substrate.size - 1);
      for (let tries = 0; tries < 60 && !isLandCell(substrate, cellIdx); tries++) cellIdx = rng.nextInt(0, substrate.size - 1);
      animals.push(
        makeAnimal(nextAnimalId++, pop.spec, cellIdx, driveWeb, pop.initialLipidScale ?? 1.0),
      );
    }
  }

  const carcasses: CarcassEntity[] = [];

  // Re-anchor substrate ledger to include substrate + plants + animals + carcasses.
  const livingTotals = addTotals(
    computePlantTotals(plantWorld.plants),
    computeAnimalAndCarcassTotals(animals, carcasses),
  );
  const combinedInit = computeSubstrateTotals(substrate, livingTotals);
  const mutableLedger = substrate.ledger as {
    initialC: number;
    initialN: number;
    initialP: number;
    initialH2o: number;
    initialORedox: number;
    initialEnergy: number;
  };
  mutableLedger.initialC = combinedInit.totalC;
  mutableLedger.initialN = combinedInit.totalN;
  mutableLedger.initialP = combinedInit.totalP;
  mutableLedger.initialH2o = combinedInit.totalH2o;
  mutableLedger.initialORedox = combinedInit.totalORedox;
  mutableLedger.initialEnergy = combinedInit.storedChemicalEnergy;

  return {
    plantWorld,
    substrate,
    driveWeb,
    animals,
    carcasses,
    nextAnimalId,
    nextCarcassId: 1,
    carcassSpoilageRate: config.carcassSpoilageRate ?? 0.08,
    temperatureOffsetC: config.temperatureOffsetC ?? 0,
    allowReproduction: config.allowReproduction ?? true,
    maxAnimals: config.maxAnimals ?? 120,
    huntAttempts: 0,
    huntKills: 0,
  };
}

/**
 * Adds a conserved fresh carcass directly (transfers zero-creation biomass if
 * called from animal death; public helper also re-anchors ledger if injected
 * for isolated tests).
 */
export function convertAnimalToCarcass(world: AnimalWorldState, animal: AnimalEntity): CarcassEntity {
  const c = animal.cellIdx;
  const sub = world.substrate;
  // Free water returns directly to soil moisture.
  sub.h2oSoil[c] = sub.h2oSoil[c]! + animal.waterPool;

  const carcass: CarcassEntity = {
    id: world.nextCarcassId++,
    cellIdx: c,
    sourceSizeClass: animal.spec.sizeClass,
    carb: animal.carbPool,
    prot: animal.protPool + animal.bodyProt,
    lipid: animal.lipidPool + animal.bodyLipid,
    freshness: 1.0,
  };

  animal.carbPool = 0;
  animal.protPool = 0;
  animal.lipidPool = 0;
  animal.waterPool = 0;
  animal.bodyProt = 0;
  animal.bodyLipid = 0;
  animal.alive = false;

  world.carcasses.push(carcass);
  return carcass;
}

/**
 * Respires metabolic energy `energyCost` from an animal's pools in physiological
 * order: `carbPool` -> `lipidPool` -> `protPool` (with rabbit-starvation penalty
 * if burning lean protein while lipid-depleted). Conserves 100% of C, N, P, H2O,
 * O2, and Energy.
 */
function burnAnimalEnergy(a: AnimalEntity, sub: SubstrateState, energyCost: number): number {
  let rem = Math.max(0, energyCost);
  const c = a.cellIdx;
  let paid = 0;

  // 1. Burn labile Carb first (1 Carb + 1 O2 -> 1 CO2 + 1 H2O + 1 Heat)
  if (rem > 0 && a.carbPool > 0 && sub.o2[c]! > 0) {
    const use = Math.min(rem / STOICHIOMETRY.E_PER_CARB, a.carbPool, sub.o2[c]! / STOICHIOMETRY.O2_PER_CARB);
    a.carbPool -= use;
    sub.o2[c] = sub.o2[c]! - use * STOICHIOMETRY.O2_PER_CARB;
    sub.co2[c] = sub.co2[c]! + use * STOICHIOMETRY.C_PER_CARB;
    sub.h2oSoil[c] = sub.h2oSoil[c]! + use * STOICHIOMETRY.H2O_PER_CARB;
    const e = use * STOICHIOMETRY.E_PER_CARB;
    sub.ledger.cumulativeHeatDissipated += e;
    paid += e;
    rem -= e;
  }

  // 2. Burn Lipid reserve next (1 Lipid + 2 O2 -> 2 CO2 + 2 H2O + 2 Heat)
  if (rem > 0 && a.lipidPool > 0 && sub.o2[c]! > 0) {
    const use = Math.min(rem / STOICHIOMETRY.E_PER_LIPID, a.lipidPool, sub.o2[c]! / STOICHIOMETRY.O2_PER_LIPID);
    a.lipidPool -= use;
    sub.o2[c] = sub.o2[c]! - use * STOICHIOMETRY.O2_PER_LIPID;
    sub.co2[c] = sub.co2[c]! + use * STOICHIOMETRY.C_PER_LIPID;
    sub.h2oSoil[c] = sub.h2oSoil[c]! + use * STOICHIOMETRY.H2O_PER_LIPID;
    const e = use * STOICHIOMETRY.E_PER_LIPID;
    sub.ledger.cumulativeHeatDissipated += e;
    paid += e;
    rem -= e;
  }

  // 3. Burn lean Protein last (1 Prot + 1 O2 -> 1 CO2 + 1 H2O + N + P + Heat)
  // If lipidPool is depleted, burning lean protein triggers "rabbit starvation":
  // extra water demand & nitrogen-deamination health stress.
  if (rem > 0 && a.protPool > 0 && sub.o2[c]! > 0) {
    const use = Math.min(rem / STOICHIOMETRY.E_PER_PROT, a.protPool, sub.o2[c]! / STOICHIOMETRY.O2_PER_PROT);
    a.protPool -= use;
    sub.o2[c] = sub.o2[c]! - use * STOICHIOMETRY.O2_PER_PROT;
    sub.co2[c] = sub.co2[c]! + use * STOICHIOMETRY.C_PER_PROT;
    sub.h2oSoil[c] = sub.h2oSoil[c]! + use * STOICHIOMETRY.H2O_PER_PROT;
    sub.n[c] = sub.n[c]! + use * STOICHIOMETRY.N_PER_PROT;
    sub.p[c] = sub.p[c]! + use * STOICHIOMETRY.P_PER_PROT;
    const e = use * STOICHIOMETRY.E_PER_PROT;
    sub.ledger.cumulativeHeatDissipated += e;
    paid += e;
    rem -= e;

    const lipidTarget = Math.max(0.05, (a.spec.targetMass * a.spec.targetFatRatio * 0.45) / STOICHIOMETRY.C_PER_LIPID);
    if (a.lipidPool / lipidTarget < 0.25) {
      a.proteinToxicityStress += use * 2.5;
      a.health = Math.max(0, a.health - use * 0.6);
      // Extra urea excretion water loss -> soil moisture (conserved)
      const ureaWater = Math.min(a.waterPool * 0.25, use * 0.6);
      a.waterPool -= ureaWater;
      sub.h2oSoil[c] = sub.h2oSoil[c]! + ureaWater;
    }
  }

  return paid;
}

/**
 * Transfers ingested food (`carb`, `prot`, `lipid`) into animal pools according
 * to `assimilationEfficiency`, returning the unassimilated fraction strictly to
 * substrate DOM.
 */
function assimilateFood(
  a: AnimalEntity,
  sub: SubstrateState,
  carb: number,
  prot: number,
  lipid: number,
): void {
  const eff = clamp01(a.spec.assimilationEfficiency);
  const c = a.cellIdx;
  a.carbPool += carb * eff;
  a.protPool += prot * eff;
  a.lipidPool += lipid * eff;

  sub.domCarb[c] = sub.domCarb[c]! + carb * (1 - eff);
  sub.domProt[c] = sub.domProt[c]! + prot * (1 - eff);
  sub.domLipid[c] = sub.domLipid[c]! + lipid * (1 - eff);
}

function neighborCells(cellIdx: number, width: number, height: number, sub?: SubstrateState): number[] {
  const x = cellIdx % width;
  const y = Math.floor(cellIdx / width);
  const list = [cellIdx];
  if (width > 1) {
    list.push(y * width + ((x + 1) % width));
    list.push(y * width + ((x - 1 + width) % width));
  }
  if (height > 1) {
    list.push(((y + 1) % height) * width + x);
    list.push(((y - 1 + height) % height) * width + x);
  }
  return sub ? list.filter((c) => c === cellIdx || isLandCell(sub, c)) : list;
}

function cellFoodSummary(
  _cellIdx: number,
  plantsInCell: readonly PlantEntity[],
  carcassesInCell: readonly CarcassEntity[],
  animalsInCell: readonly AnimalEntity[],
  self: AnimalEntity,
) {
  let foliageCarb = 0;
  let foliageProt = 0;
  let foliageDefense = 0;
  let seedLipid = 0;
  let seedProt = 0;
  for (const pl of plantsInCell) {
    if (!pl.alive) continue;
    foliageCarb += pl.leavesCarb;
    foliageProt += pl.leavesProt;
    foliageDefense += pl.defenseCarb + pl.defenseProt * 1.6;
    seedLipid += pl.seedLipid;
    seedProt += pl.seedProt;
  }

  let carcassCarb = 0;
  let carcassProt = 0;
  let carcassLipid = 0;
  for (const car of carcassesInCell) {
    if (car.freshness <= 0.05) continue;
    carcassCarb += car.carb;
    carcassProt += car.prot;
    carcassLipid += car.lipid;
  }

  let predatorCount = 0;
  let preyProt = 0;
  let preyLipid = 0;
  let safestPreyRisk = Infinity;
  for (const other of animalsInCell) {
    if (!other.alive || other.id === self.id) continue;
    if (other.spec.isPredator && !self.spec.isPredator) {
      predatorCount += 1;
    }
    // No ban on intraguild predation (predators may hunt other species including predators/omnivores);
    // attacking larger or well-armed prey carries defensive counter-injury risk.
    if (
      (self.spec.diet === "carnivore" || self.spec.diet === "omnivore") &&
      other.spec.speciesId !== self.spec.speciesId
    ) {
      preyProt += other.bodyProt + other.protPool;
      preyLipid += other.bodyLipid + other.lipidPool;
      const risk = (other.spec.targetMass / Math.max(0.4, self.spec.targetMass)) * other.spec.huntingSkill * (0.5 + 0.5 * other.health);
      if (risk < safestPreyRisk) safestPreyRisk = risk;
    }
  }

  return {
    foliageCarb,
    foliageProt,
    foliageDefense,
    seedLipid,
    seedProt,
    carcassCarb,
    carcassProt,
    carcassLipid,
    predatorCount,
    preyProt,
    preyLipid,
    safestPreyRisk: Number.isFinite(safestPreyRisk) ? safestPreyRisk : 0,
  };
}

/**
 * Open, drinkable surface water: pooled/saturated soil (springs, seeps, shallow pools
 * in low ground above field capacity 5.0, e.g. h2oSoil >= 8.0) OR adjacent to a river/lake
 * bank cell. Non-pooled dry soil moisture is NOT drinkable.
 */
export function hasOpenDrinkableWater(sub: SubstrateState, cellIdx: number): boolean {
  if ((sub.h2oSoil[cellIdx] ?? 0) >= 8.0) return true;
  const { width, height } = sub.config;
  const x = cellIdx % width;
  const y = Math.floor(cellIdx / width);
  const nbrs = [
    x + 1 < width ? y * width + x + 1 : -1,
    x - 1 >= 0 ? y * width + x - 1 : -1,
    y + 1 < height ? (y + 1) * width + x : -1,
    y - 1 >= 0 ? (y - 1) * width + x : -1,
  ];
  for (const n of nbrs) {
    if (n < 0) continue;
    if (!isLandCell(sub, n) || (sub.h2oSoil[n] ?? 0) >= 8.0) return true;
  }
  return false;
}

/**
 * Pure 1D pursuit kinematics (zero dice rolls, zero calibration toward a field target).
 * Integrates stalking approach, hunter vs. prey position, velocity, acceleration, endurance/stamina,
 * group-hunt endurance/flanking (`packSize`, PMC4229308 [V] / PMC4766088 [V]), cover, and escape distance.
 */
function simulatePhysicalChase(
  hunter: AnimalEntity,
  prey: AnimalEntity,
  packSize = 1,
): {
  readonly caught: boolean;
  readonly chaseSec: number;
} {
  const dtSim = 0.5;
  const hSpec = hunter.spec;
  const pSpec = prey.spec;
  const hHealth = 0.55 + 0.45 * hunter.health;
  // Vulnerable prey (young <30d, old >8y, injured/sick) suffer lower sprint & endurance.
  const agePenalty = prey.age < 30 ? 0.72 : prey.age > 365 * 8 ? 0.78 : 1.0;
  const pHealth = (0.45 + 0.55 * prey.health) * agePenalty;

  // Stalking approach closes initial ambush distance using local cover (PMC4766088 [V]).
  const baseDetect = pSpec.detectionRangeM ?? 50;
  const stalkFactor = 0.55 - Math.min(0.28, (hunter.shelterLevel + prey.shelterLevel) * 0.2);
  const headStartM = Math.max(8, baseDetect * stalkFactor);
  const escapeDistM = Math.max(headStartM + 10, (pSpec.escapeDistM ?? 220) * (1 - 0.3 * prey.shelterLevel));

  // Group hunting pools flanking/endurance (diminishing returns past 3-4 hunters, PMC4229308 [V]).
  const effectivePack = Math.max(1, packSize);
  const packEnduranceMult = 1 + 0.45 * Math.min(3, effectivePack - 1);
  const packFlankMult = 1 + 0.08 * Math.min(3, effectivePack - 1);

  const hTop = (hSpec.topSpeedMS ?? 15) * hHealth * packFlankMult;
  const pTop = (pSpec.topSpeedMS ?? 13.5) * pHealth;
  const hAcc = (hSpec.accelMS2 ?? 4.5) * hHealth;
  const pAcc = (pSpec.accelMS2 ?? 4.0) * pHealth;
  const hStamMax = (hSpec.staminaSec ?? 75) * hHealth * packEnduranceMult;
  const pStamMax = (pSpec.staminaSec ?? 90) * pHealth;

  let hPos = 0;
  let pPos = headStartM;
  let hVel = 0;
  let pVel = 0;
  let hStam = hStamMax;
  let pStam = pStamMax;
  let t = 0;
  const maxSec = Math.max(hStamMax, pStamMax) + 15;

  while (t < maxSec) {
    const hMaxNow = hStam > 0 ? hTop : hTop * 0.45;
    const pMaxNow = pStam > 0 ? pTop : pTop * 0.55;
    hVel = Math.min(hMaxNow, hVel + hAcc * dtSim);
    pVel = Math.min(pMaxNow, pVel + pAcc * dtSim);
    hPos += hVel * dtSim;
    pPos += pVel * dtSim;
    hStam -= dtSim;
    pStam -= dtSim;
    t += dtSim;

    if (hPos >= pPos) return { caught: true, chaseSec: t };
    if (pPos >= escapeDistM || (hStam <= 0 && hVel <= pVel)) return { caught: false, chaseSec: t };
  }
  return { caught: false, chaseSec: t };
}

/** Fallback conversion from legacy 240-tick orbit to real 365-day year [T]. */
const LEGACY_DAYS_PER_TICK = 365 / 240;

/**
 * Advances the complete Substrate + Plant + Animal + Carcass world by `dtDays`
 * (supports fractional steps such as 0.5 / 0.25 d).
 * Legacy per-tick rates are converted to per-day via `1 / 1.5208` [T] and integrated
 * with `1 - exp(-r*dt)` for proportional decay/turnover or `r*dt` for flux rates.
 */
export function stepAnimalWorld(world: AnimalWorldState, dtDays = 1): void {
  if (dtDays <= 0) return;
  const steps = Math.max(1, Math.ceil(dtDays));
  const subDt = dtDays / steps;
  for (let s = 0; s < steps; s++) {
    stepAnimalWorldSubStep(world, subDt);
  }
}

function stepAnimalWorldSubStep(world: AnimalWorldState, dt: number): void {
  const sub = world.substrate;
  const { width, height } = sub.config;
  const k = 1 / LEGACY_DAYS_PER_TICK; // [T] per-day fallback conversion factor
  const expFrac = (rPerDay: number): number => 1 - Math.exp(-Math.max(0, rPerDay) * dt);
  // Physical rule: terrestrial animals cannot stand on open water; strand-relocate to nearest shore.
  for (const an of world.animals) {
    if (an.alive && !isLandCell(sub, an.cellIdx)) (an as { cellIdx: number }).cellIdx = nearestLandCell(sub, an.cellIdx);
  }

  // Build per-cell indices in canonical sorted order.
  const plantsByCell: PlantEntity[][] = Array.from({ length: sub.size }, () => []);
  for (const pl of world.plantWorld.plants) {
    if (pl.alive) plantsByCell[pl.cellIdx]!.push(pl);
  }

  const animalsByCell: AnimalEntity[][] = Array.from({ length: sub.size }, () => []);
  for (const a of world.animals) {
    if (a.alive) animalsByCell[a.cellIdx]!.push(a);
  }

  const carcassesByCell: CarcassEntity[][] = Array.from({ length: sub.size }, () => []);
  for (const car of world.carcasses) {
    if (car.carb + car.prot + car.lipid > 1e-7) {
      carcassesByCell[car.cellIdx]!.push(car);
    }
  }

  const newbornAnimals: AnimalEntity[] = [];
  const livingCount = world.animals.filter((a) => a.alive).length;

  // Step each living animal in canonical ID order using event-aligned action bouts.
  // Guarantees dt-invariance across 1.0 d / 0.5 d / 0.25 d because every bout runs for
  // its exact real-time duration rather than clamping to the outer step size.
  for (const a of world.animals) {
    if (!a.alive) continue;
    let rem = dt;
    let guard = 0;
    while (rem > 1e-9 && a.alive && guard < 200) {
      guard += 1;
      const c = a.cellIdx;
      const temp = sub.temperatureC[c]! + world.temperatureOffsetC;
      const coldDelta = Math.max(0, a.spec.comfortTempC - temp);
      const heatDelta = Math.max(0, temp - (a.spec.comfortTempC + 14));
      const effectiveExposure = coldDelta * (1 - 0.65 * a.shelterLevel) + heatDelta * (1 - 0.4 * a.shelterLevel);

      const here = cellFoodSummary(
        c,
        plantsByCell[c]!,
        carcassesByCell[c]!,
        animalsByCell[c]!,
        a,
      );
      let nearbyPredators = here.predatorCount;
      for (const nCell of neighborCells(c, width, height, sub)) {
        if (nCell === c) continue;
        for (const other of animalsByCell[nCell]!) {
          if (other.alive && other.spec.isPredator && !a.spec.isPredator) {
            nearbyPredators += 0.45;
          }
        }
      }

      const mTarget = a.spec.targetMass;
      const hunterMass = mTarget;
      const targetCarb = mTarget * 0.35;
      const targetProt = mTarget * 0.22;
      const targetLipid = Math.max(0.05, (mTarget * a.spec.targetFatRatio * 0.6) / STOICHIOMETRY.C_PER_LIPID);
      const targetWater = mTarget * 0.9;

      const mCarb = clamp01(a.carbPool / targetCarb);
      const mProt = clamp01(a.protPool / targetProt);
      const mLipid = clamp01(a.lipidPool / targetLipid);
      const mWater = clamp01(a.waterPool / targetWater);

      const predatorPenalty = Math.min(0.75, nearbyPredators * 0.42);
      const thermalPenalty = Math.min(0.45, effectiveExposure / 26);
      const injuryPenalty = (1 - a.health) * 0.5;
      const mSafetyThermal = clamp01(1 - predatorPenalty - thermalPenalty - injuryPenalty);

      const reproReady = clamp01(
        Math.min(
          (a.protPool + a.bodyProt * 0.3) / Math.max(0.1, a.spec.obligateReproCost * 0.8),
          (a.lipidPool * STOICHIOMETRY.C_PER_LIPID) / Math.max(0.05, a.spec.obligateReproCost * 0.35),
        ),
      );
      const mRepro = clamp01(1 - 0.85 * reproReady);
      const mKin = a.dependents > 0 ? clamp01(1 - 0.35 * a.dependents * (1 - Math.min(mCarb, mLipid))) : 1.0;

      const drives = evaluateDriveWeb(world.driveWeb, {
        A1_ENERGY_CARB: mCarb,
        A2_PROTEIN: mProt,
        A3_LIPID: mLipid,
        A4_HYDRATION: mWater,
        A5_SAFETY_THERMAL: mSafetyThermal,
        A6_REPRODUCTION: mRepro,
        A7_KIN_OFFSPRING: mKin,
      });
      a.lastDrives = drives;

      const startingNewBout = a.actionTimerDays <= 1e-9;
      let actionToRun: AnimalActionId = a.lastAction;
      let targetCellForMove: number | undefined = a.activeTargetCell;

      if (startingNewBout) {
        const u = drives.urgencies;
        const scores: { action: AnimalActionId; value: number; targetCell?: number }[] = [];

        if ((a.spec.diet === "herbivore" || a.spec.diet === "omnivore") && here.foliageCarb + here.foliageProt > 0.02) {
          const defFactor = 1 / (1 + 0.9 * here.foliageDefense);
          const gainCarb = Math.min(0.28 * mTarget, here.foliageCarb * 0.22) * defFactor;
          const gainProt = Math.min(0.14 * mTarget, here.foliageProt * 0.22) * defFactor;
          scores.push({
            action: "GRAZE_FOLIAGE",
            value: u.A1_ENERGY_CARB * (gainCarb / targetCarb) + u.A2_PROTEIN * (gainProt / targetProt) - 0.04,
          });
        }

        if ((a.spec.diet === "herbivore" || a.spec.diet === "omnivore") && here.seedLipid + here.seedProt > 0.005) {
          const gainLipid = Math.min(0.18 * mTarget, here.seedLipid * 0.55);
          const gainProt = Math.min(0.1 * mTarget, here.seedProt * 0.55);
          scores.push({
            action: "FORAGE_SEEDS",
            value:
              u.A3_LIPID * (gainLipid / targetLipid) * 1.15 +
              u.A1_ENERGY_CARB * ((gainLipid * 1.6) / targetCarb) +
              u.A2_PROTEIN * (gainProt / targetProt) -
              0.08,
          });
        }

        if (
          (a.spec.diet === "omnivore" || a.spec.diet === "carnivore") &&
          here.carcassProt + here.carcassLipid + here.carcassCarb > 0.01
        ) {
          const bite = 0.25 * hunterMass;
          const totalC = here.carcassCarb + here.carcassProt + here.carcassLipid * 2;
          const frac = Math.min(1, bite / Math.max(1e-6, totalC));
          scores.push({
            action: "SCAVENGE_CARCASS",
            value:
              u.A1_ENERGY_CARB * ((here.carcassCarb * frac + here.carcassLipid * frac * 1.5) / targetCarb) +
              u.A2_PROTEIN * ((here.carcassProt * frac) / targetProt) +
              u.A3_LIPID * ((here.carcassLipid * frac) / targetLipid) -
              0.05,
          });
        }

        if ((a.spec.diet === "carnivore" || a.spec.diet === "omnivore") && here.preyProt + here.preyLipid > 0.05) {
          const expectedProt = Math.min(0.32 * hunterMass, here.preyProt * 0.35) * a.spec.huntingSkill;
          const expectedLipid = Math.min(0.18 * hunterMass, here.preyLipid * 0.35) * a.spec.huntingSkill;
          scores.push({
            action: "HUNT_PREY",
            value:
              u.A1_ENERGY_CARB * ((expectedLipid * 1.5) / targetCarb) +
              u.A2_PROTEIN * (expectedProt / targetProt) +
              u.A3_LIPID * (expectedLipid / targetLipid) * 1.1 -
              (0.18 + here.safestPreyRisk * 0.25),
          });
        }

        // Open drinkable surface water only (springs, streams, pools, or bank cells).
        const hasWaterHere = hasOpenDrinkableWater(sub, c);
        if (hasWaterHere && mWater < 0.95) {
          const gainW = Math.min(targetWater - a.waterPool, Math.max(0.1, sub.h2oSoil[c]!) * 0.25, 0.4 * targetWater);
          scores.push({ action: "DRINK", value: u.A4_HYDRATION * (gainW / targetWater) * 1.4 - 0.01 });
        }

        if (nearbyPredators > 0 && !a.spec.isPredator) {
          const fleeRelief = Math.min(0.7, nearbyPredators * 0.45);
          scores.push({
            action: "FLEE_HIDE",
            value: u.A5_SAFETY_THERMAL * fleeRelief * (drives.regimes.A5_SAFETY_THERMAL === "acute" ? 1.25 : 0.6) - 0.06,
          });
        }

        if (coldDelta + heatDelta > 2.0 && a.shelterLevel < 0.95) {
          const remainingGap = (coldDelta * 0.65 + heatDelta * 0.4) * (0.95 - a.shelterLevel);
          const multiTickComfortRelief = Math.min(0.85, remainingGap / 14);
          const predatorPenaltyOnBuilding = nearbyPredators > 0 ? 0.15 : 1.0;
          scores.push({
            action: "BUILD_SHELTER",
            value: u.A5_SAFETY_THERMAL * multiTickComfortRelief * predatorPenaltyOnBuilding - 0.03,
          });
        }

        let bestNeighbor = c;
        let bestMoveScore = -Infinity;
        for (const nCell of neighborCells(c, width, height, sub)) {
          if (nCell === c) continue;
          const nb = cellFoodSummary(
            nCell,
            plantsByCell[nCell]!,
            carcassesByCell[nCell]!,
            animalsByCell[nCell]!,
            a,
          );
          let cellAttr = 0;
          if (a.spec.diet === "herbivore" || a.spec.diet === "omnivore") {
            cellAttr += u.A1_ENERGY_CARB * Math.min(1, nb.foliageCarb / (targetCarb + 0.5)) * 0.45;
            cellAttr += u.A3_LIPID * Math.min(1, nb.seedLipid / (targetLipid + 0.1)) * 0.85;
          }
          if (a.spec.diet === "carnivore" || a.spec.diet === "omnivore") {
            cellAttr += u.A2_PROTEIN * Math.min(1, (nb.carcassProt + nb.preyProt) / (targetProt + 0.5)) * 0.6;
            cellAttr += u.A3_LIPID * Math.min(1, (nb.carcassLipid + nb.preyLipid) / (targetLipid + 0.1)) * 0.9;
          }
          // Seek water in neighboring cells strongly only when NOT already standing at open water.
          if (!hasWaterHere) {
            cellAttr += u.A4_HYDRATION * (hasOpenDrinkableWater(sub, nCell) ? 0.65 : Math.min(0.25, sub.h2oSoil[nCell]! / 16.0));
          }
          if (!a.spec.isPredator) {
            cellAttr -= u.A5_SAFETY_THERMAL * nb.predatorCount * 0.9;
          }
          const moveVal = cellAttr - 0.14;
          if (moveVal > bestMoveScore) {
            bestMoveScore = moveVal;
            bestNeighbor = nCell;
          }
        }
        if (bestNeighbor !== c) {
          scores.push({ action: "MOVE", value: bestMoveScore, targetCell: bestNeighbor });
        }

        if (
          world.allowReproduction &&
          livingCount + newbornAnimals.length < world.maxAnimals &&
          a.protPool >= a.spec.obligateReproCost * 0.45 &&
          a.lipidPool * STOICHIOMETRY.C_PER_LIPID >= a.spec.obligateReproCost * 0.25 &&
          a.waterPool >= a.spec.obligateReproCost * 0.5
        ) {
          scores.push({ action: "REPRODUCE", value: u.A6_REPRODUCTION * 0.65 - 0.08 });
        }

        scores.push({ action: "REST", value: 0.01 });

        let chosen = scores[0]!;
        for (let i = 1; i < scores.length; i++) {
          if (scores[i]!.value > chosen.value) {
            chosen = scores[i]!;
          }
        }
        actionToRun = chosen.action;
        targetCellForMove = chosen.targetCell;
        a.lastAction = actionToRun;
        a.activeTargetCell = targetCellForMove;
        a.actionTimerDays = ACTION_DURATION_DAYS[actionToRun];
        a.actionCounts[actionToRun] += 1;
      }

      const bDt = Math.min(rem, a.actionTimerDays > 1e-9 ? a.actionTimerDays : ACTION_DURATION_DAYS[actionToRun]);
      const bExp = (rPerDay: number): number => 1 - Math.exp(-Math.max(0, rPerDay) * bDt);
      a.actionTimerDays = Math.max(0, a.actionTimerDays - bDt);
      a.actionDays[actionToRun] += bDt;
      a.age += bDt;
      rem -= bDt;

      // Kleiber's law allometric scaling: resting/activity metabolic demand scales as M^0.75
      // (Kleiber 1947; Nagy 2005, PubMed 15855393 [V]; FMR/RMR ~2.6-2.8, PubMed 35612973 [V]).
      const mBmr = Math.pow(hunterMass, 0.75);
      let activityEnergy = 0.008 * k * mBmr * bDt;
      switch (actionToRun) {
        case "GRAZE_FOLIAGE": {
          activityEnergy = 0.016 * k * mBmr * bDt;
          const targetPlant = plantsByCell[c]!.find((pl) => pl.alive && pl.leavesCarb + pl.leavesProt > 0.01);
          if (targetPlant) {
            const defFactor = 1 / (1 + 0.9 * (targetPlant.defenseCarb + targetPlant.defenseProt * 1.6));
            const leafFrac = bExp(0.28 * k);
            const takeCarb = Math.min(0.32 * k * mBmr * bDt, targetPlant.leavesCarb * leafFrac) * defFactor;
            const takeProt = Math.min(0.18 * k * mBmr * bDt, targetPlant.leavesProt * leafFrac) * defFactor;
            const leafBefore = Math.max(1e-6, targetPlant.leavesCarb + targetPlant.leavesProt);
            targetPlant.leavesCarb -= takeCarb;
            targetPlant.leavesProt -= takeProt;
            targetPlant.damageCue = clamp01(targetPlant.damageCue + 0.25 * k * bDt);
            // Conserved moisture from green forage (PMC6015622 [V] mean ~59% water, higher in wet season).
            const wetFactor = 0.35 + 0.4 * clamp01((sub.h2oSoil[c] ?? 0) / 10.0);
            const wantFoodWater = (takeCarb + takeProt) * (wetFactor / Math.max(0.25, 1 - wetFactor));
            const foodWater = Math.min(wantFoodWater, targetPlant.waterPool * Math.min(0.5, (takeCarb + takeProt) / leafBefore));
            if (foodWater > 0) {
              targetPlant.waterPool -= foodWater;
              a.waterPool += foodWater;
            }
            assimilateFood(a, sub, takeCarb, takeProt, 0);
          }
          break;
        }
        case "FORAGE_SEEDS": {
          activityEnergy = 0.022 * k * mBmr * bDt;
          let bestPl: PlantEntity | undefined;
          for (const pl of plantsByCell[c]!) {
            if (pl.alive && (!bestPl || pl.seedLipid > bestPl.seedLipid)) {
              bestPl = pl;
            }
          }
          if (bestPl && bestPl.seedLipid + bestPl.seedProt > 0) {
            const seedFrac = bExp(0.65 * k);
            const takeLipid = Math.min(0.24 * k * mBmr * bDt, bestPl.seedLipid * seedFrac);
            const takeProt = Math.min(0.14 * k * mBmr * bDt, bestPl.seedProt * seedFrac);
            bestPl.seedLipid -= takeLipid;
            bestPl.seedProt -= takeProt;
            assimilateFood(a, sub, 0, takeProt, takeLipid);
          }
          break;
        }
        case "SCAVENGE_CARCASS": {
          activityEnergy = 0.016 * k * mBmr * bDt;
          if (startingNewBout) {
            const car = carcassesByCell[c]!.find((kCar) => kCar.freshness > 0.05 && kCar.carb + kCar.prot + kCar.lipid > 0);
            if (car) {
              const mealCap = 0.25 * hunterMass;
              const avail = car.carb + car.prot + car.lipid * STOICHIOMETRY.C_PER_LIPID;
              const frac = Math.min(1, mealCap / Math.max(1e-6, avail));
              const tc = car.carb * frac;
              const tp = car.prot * frac;
              const tl = car.lipid * frac;
              car.carb -= tc;
              car.prot -= tp;
              car.lipid -= tl;
              assimilateFood(a, sub, tc, tp, tl);
            }
          }
          break;
        }
        case "HUNT_PREY": {
          activityEnergy = 0.036 * k * mBmr * bDt;
          if (startingNewBout) {
            // Select most vulnerable prey (young, old, injured/sick, or lowest defensive risk).
            let prey: AnimalEntity | undefined;
            let bestScore = -Infinity;
            for (const other of animalsByCell[c]!) {
              if (!other.alive || other.id === a.id || other.spec.speciesId === a.spec.speciesId) continue;
              const risk =
                (other.spec.targetMass / Math.max(0.4, hunterMass)) *
                other.spec.huntingSkill *
                (0.5 + 0.5 * other.health);
              const ageVuln = other.age < 30 ? 0.8 : other.age > 365 * 8 ? 0.6 : 0;
              const vulnScore = (1 - other.health) * 2.0 + ageVuln + 1 / (1 + risk);
              if (vulnScore > bestScore) {
                bestScore = vulnScore;
                prey = other;
              }
            }
            if (prey) {
              world.huntAttempts += 1;
              // Group hunting: count living conspecific predators in the same cell (PMC4229308 [V]).
              let packSize = 0;
              for (const ally of animalsByCell[c]!) {
                if (ally.alive && ally.spec.speciesId === a.spec.speciesId) packSize += 1;
              }
              const chase = simulatePhysicalChase(a, prey, packSize);
              const counterInjury = Math.min(
                0.45,
                0.22 * (prey.spec.targetMass / Math.max(0.4, hunterMass)) * prey.spec.huntingSkill * (0.5 + 0.5 * prey.health),
              );
              if (counterInjury > 0.01) {
                a.health = Math.max(0, a.health - counterInjury * 0.5);
              }
              if (chase.caught) {
                world.huntKills += 1;
                // Transfer fresh prey moisture before convertAnimalToCarcass releases it (conserved!).
                const preyWaterAvail = prey.waterPool;
                prey.causeOfDeath = "injury_predation";
                const fresh = convertAnimalToCarcass(world, prey);
                carcassesByCell[c]!.push(fresh);
                const mealCap = 0.25 * hunterMass;
                const avail = fresh.carb + fresh.prot + fresh.lipid * STOICHIOMETRY.C_PER_LIPID;
                const frac = Math.min(1, mealCap / Math.max(1e-6, avail));
                const tc = fresh.carb * frac;
                const tp = fresh.prot * frac;
                const tl = fresh.lipid * frac;
                fresh.carb -= tc;
                fresh.prot -= tp;
                fresh.lipid -= tl;
                assimilateFood(a, sub, tc, tp, tl);
                // Reclaim moisture portion from substrate water returned by prey carcass (exact conservation).
                const drinkablePreyWater = Math.min(preyWaterAvail * frac, sub.h2oSoil[c] ?? 0, targetWater * 1.1 - a.waterPool);
                if (drinkablePreyWater > 0) {
                  sub.h2oSoil[c] = sub.h2oSoil[c]! - drinkablePreyWater;
                  a.waterPool += drinkablePreyWater;
                }
              } else if (counterInjury > 0.01) {
                a.health = Math.max(0, a.health - counterInjury * 0.5);
              }
            }
          }
          break;
        }
        case "DRINK": {
          activityEnergy = 0.012 * k * mBmr * bDt;
          // A 15-min drinking bout (ACTION_DURATION_DAYS.DRINK) replenishes up to ~40% of body water capacity.
          const drinkRatePerDay = (0.4 * targetWater) / ACTION_DURATION_DAYS.DRINK;
          const takeW = Math.min(
            targetWater * 1.1 - a.waterPool,
            Math.max(0, sub.h2oSoil[c]!) * 0.25,
            drinkRatePerDay * bDt,
          );
          if (takeW > 0) {
            sub.h2oSoil[c] = sub.h2oSoil[c]! - takeW;
            a.waterPool += takeW;
          }
          break;
        }
        case "FLEE_HIDE": {
          activityEnergy = 0.03 * k * mBmr * bDt;
          if (startingNewBout && here.predatorCount > 0) {
            let safest = c;
            let minPred = here.predatorCount;
            for (const nCell of neighborCells(c, width, height, sub)) {
              const pCount = animalsByCell[nCell]!.filter((o) => o.alive && o.spec.isPredator).length;
              if (pCount < minPred) {
                minPred = pCount;
                safest = nCell;
              }
            }
            a.cellIdx = safest;
          }
          break;
        }
        case "BUILD_SHELTER": {
          activityEnergy = 0.025 * k * mBmr * bDt;
          a.shelterLevel = Math.min(0.95, a.shelterLevel + 0.12 * k * bDt);
          break;
        }
        case "MOVE": {
          activityEnergy = 0.028 * k * mBmr * bDt;
          if (startingNewBout && targetCellForMove !== undefined) {
            a.cellIdx = targetCellForMove;
            a.shelterLevel = Math.max(0, a.shelterLevel * 0.7);
          }
          break;
        }
        case "REPRODUCE": {
          activityEnergy = 0.035 * k * mBmr * bDt;
          if (startingNewBout) {
            const costProt = a.spec.obligateReproCost * 0.4;
            const costLipid = (a.spec.obligateReproCost * 0.2) / STOICHIOMETRY.C_PER_LIPID;
            const costWater = a.spec.obligateReproCost * 0.45;
            const costCarb = Math.min(a.carbPool * 0.3, a.spec.obligateReproCost * 0.15);

            if (a.protPool >= costProt && a.lipidPool >= costLipid && a.waterPool >= costWater) {
              a.protPool -= costProt;
              a.lipidPool -= costLipid;
              a.waterPool -= costWater;
              a.carbPool -= costCarb;

              const child = makeAnimal(world.nextAnimalId++, a.spec, a.cellIdx, world.driveWeb, 1.0);
              child.bodyProt = costProt * 0.65;
              child.protPool = costProt * 0.35;
              child.bodyLipid = costLipid * 0.5;
              child.lipidPool = costLipid * 0.5;
              child.carbPool = costCarb;
              child.waterPool = costWater;
              child.shelterLevel = a.shelterLevel * 0.5;
              newbornAnimals.push(child);
            }
          }
          break;
        }
        case "REST": {
          activityEnergy = 0.008 * k * mBmr * bDt;
          if (a.health < 1.0 && a.protPool > 0.05 && a.lipidPool > 0.02) {
            a.health = Math.min(1.0, a.health + 0.04 * k * bDt);
          }
          break;
        }
      }

      const thermalCost = 0.0025 * k * mBmr * effectiveExposure * bDt;
      const totalEnergyDemand = activityEnergy + thermalCost;
      const paid = burnAnimalEnergy(a, sub, totalEnergyDemand);

      // Conserved evaporative water loss -> atmospheric vapor (allometric M^0.75, Nagy & Peterson 1988 [V]).
      const waterLoss = Math.min(
        a.waterPool * bExp(0.25 * k),
        0.015 * mBmr * (1 + Math.max(0, temp - 15) * 0.03) * bDt,
      );
      a.waterPool -= waterLoss;
      sub.h2oVapor[a.cellIdx] = sub.h2oVapor[a.cellIdx]! + waterLoss;

      if (actionToRun !== "BUILD_SHELTER") {
        a.shelterLevel = Math.max(0, a.shelterLevel - 0.006 * k * bDt);
      }

      if (paid < totalEnergyDemand * 0.3 || a.waterPool < 1e-4 || a.health <= 0.05) {
        a.causeOfDeath =
          a.waterPool < 1e-4
            ? "dehydration"
            : paid < totalEnergyDemand * 0.3 || a.proteinToxicityStress > 0.5
              ? "starvation"
              : "injury_predation";
        convertAnimalToCarcass(world, a);
      }
    }
  }

  for (const child of newbornAnimals) {
    world.animals.push(child);
  }

  // Temperature-dependent carcass spoilage: ~0.12 / d at 20°C (~8 d mean residence [T]).
  for (const car of world.carcasses) {
    if (car.carb + car.prot + car.lipid <= 1e-9) continue;
    const c = car.cellIdx;
    const temp = sub.temperatureC[c]! + world.temperatureOffsetC;
    const spoilFrac = expFrac(world.carcassSpoilageRate * k * thermalFactor(temp));
    const sc = car.carb * spoilFrac;
    const sp = car.prot * spoilFrac;
    const sl = car.lipid * spoilFrac;
    car.carb -= sc;
    car.prot -= sp;
    car.lipid -= sl;
    car.freshness = Math.max(0, car.freshness * (1 - spoilFrac));
    sub.domCarb[c] = sub.domCarb[c]! + sc;
    sub.domProt[c] = sub.domProt[c]! + sp;
    sub.domLipid[c] = sub.domLipid[c]! + sl;
  }

  // Advance plants and abiotic substrate (hydrology, decomposers, diffusion).
  stepPlantWorld(world.plantWorld, dt);
}

export function auditAnimalWorldConservation(
  world: AnimalWorldState,
  tolerance = 1e-9,
): ConservationAudit {
  const living = addTotals(
    computePlantTotals(world.plantWorld.plants),
    computeAnimalAndCarcassTotals(world.animals, world.carcasses),
  );
  return auditSubstrateConservation(world.substrate, living, tolerance);
}
