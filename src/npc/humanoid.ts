/**
 * PROVENANCE: verbatim-logic port from the same source workspace as
 * `@ecology/driveWeb.ts`/`@ecology/substrate.ts`/`@ecology/geology.ts`/
 * `@ecology/plants.ts`/`@ecology/animals.ts`/`@ecology/functionalWeb.ts`
 * (see those files' headers) -- `humanoid.ts`, `exegesis-unified`, branch
 * `drive-web-w1`, commit `79f35e4` (`packages/world-engine/src/drive-web/
 * humanoid.ts`). First module of the world-engine layer of the
 * `drive-web-w1` chain being ported per
 * `docs/design/drive-web-world-integration-plan.md` (option C): the
 * dependency order is `humanoid.ts` -> `construction.ts` -> `genesis.ts`
 * (confirmed by each file's own imports before starting this increment).
 *
 * This is the first module in the chain to use this project's real
 * `Knot` type (`@core/types`) and `@knot/index`'s `createEmptyKnot`/
 * `recordEvent` -- both confirmed byte-identical between the source
 * workspace and this project in an earlier increment (see
 * `src/ecology/driveWeb.ts`'s header), so no adaptation was needed
 * there. `HumanoidNpc` is NOT this project's `Npc` type (`{ id, knot,
 * braid, lens }`, a pure projection over `knot.events` with no mutable
 * body state) -- it is its own, unrelated record with real mutable
 * physiological pools (`carbPool`, `bodyLipid`, etc.), same as
 * `AnimalEntity`/`PlantEntity` in the ecology layer. It carries a real
 * `Knot` (so other NPCs' `inferPartnerValueFromKnot` can read its
 * witnessed events) but is not itself an `Npc`. Translating a finished
 * `genesis.ts` run's `HumanoidNpc`s into this project's actual `Npc`s is
 * the separate, later translation-layer work (Task #65), not attempted
 * here.
 *
 * One import-path fix, same pattern as every prior module in this chain:
 * the source's `@ecology/drive-web/index` -> this project's
 * `@ecology/index` (the barrel added when the ecology layer was ported,
 * confirmed to export every name this file imports: `DEFAULT_SPECIES`,
 * `STOICHIOMETRY`, `auditSubstrateConservation`, `clamp01`,
 * `computeAnimalAndCarcassTotals`, `computePlantTotals`,
 * `computeSubstrateTotals`, `convertAnimalToCarcass`, `createAnimalWorld`,
 * `evaluateDriveWeb`, `isLandCell`, `nearestLandCell`, `stepAnimalWorld`,
 * and the `AnimalEntity`/`AnimalWorldConfig`/`AnimalWorldState`/
 * `CarcassEntity`/`ConservationAudit`/`DriveWebConfig`/`DriveWebResult`/
 * `ElementalTotals`/`PlantEntity`/`SubstrateState` types) -- no logic
 * change.
 *
 * Original header follows, unchanged:
 *
 * Phase W3 — 11-Drive Conserved Humanoid NPC Web & Empirical World-Modeling.
 *
 * Extends Phase W2's conserved 3-tier biosphere (`@ecology/drive-web`) with
 * humanoid NPCs running 11 coupled drives through the exact same `evaluateDriveWeb`
 * engine (`A1`–`A7` biological axes + `H8`–`H11` social-cognitive axes):
 *   - H8_COMFORT               : surplus extension of A5 (shelter, thermal control,
 *                                food preservation against carcass spoilage)
 *   - H9_BELONGING_RECIPROCITY : band variance-pooling & sharing ledger from `Knot`
 *   - H10_PARTNER_VALUE        : endogenous standing inferred by bandmates from
 *                                observed `Knot` events (zero hardcoded `statusWeight`)
 *   - H11_WORLD_MODEL          : empirical uncertainty reduction, tool/tracking mastery,
 *                                and payoff-biased peer imitation
 *
 * No hardcoded "gather -> hunt small -> hunt large" instructions exist anywhere.
 * Foraging progression emerges from local depletion, lipid bottlenecks, empirical
 * belief updates + skill mastery, carcass spoilage, and cooperative sharing.
 *
 * Exact conservation (`C, N, P, H2O, O2-redox, Energy < 1e-9`) across Substrate +
 * Plants + Animals + Carcasses + Humanoids + Preserved Stores. Strictly
 * deterministic: zero Math.random, zero runtime probability rolls.
 */

import { createRng } from "@core/rng";
import type { Knot } from "@core/types";
import {
  DEFAULT_SPECIES,
  STOICHIOMETRY,
  auditSubstrateConservation,
  clamp01,
  computeAnimalAndCarcassTotals,
  computePlantTotals,
  computeSubstrateTotals,
  convertAnimalToCarcass,
  createAnimalWorld,
  evaluateDriveWeb,
  isLandCell,
  nearestLandCell,
  stepAnimalWorld,
  type AnimalEntity,
  type AnimalWorldConfig,
  type AnimalWorldState,
  type CarcassEntity,
  type ConservationAudit,
  type DriveWebConfig,
  type DriveWebResult,
  type ElementalTotals,
  type PlantEntity,
  type SubstrateState,
} from "@ecology/index";
import { createEmptyKnot, recordEvent } from "@knot/index";

export type HumanoidDriveId =
  | "A1_ENERGY_CARB"
  | "A2_PROTEIN"
  | "A3_LIPID"
  | "A4_HYDRATION"
  | "A5_SAFETY_THERMAL"
  | "A6_REPRODUCTION"
  | "A7_KIN_OFFSPRING"
  | "H8_COMFORT"
  | "H9_BELONGING_RECIPROCITY"
  | "H10_PARTNER_VALUE"
  | "H11_WORLD_MODEL";

export type ForagingMode =
  | "GATHER_PLANTS"
  | "FORAGE_SEEDS"
  | "HUNT_SMALL"
  | "HUNT_LARGE";

export type HumanoidActionId =
  | ForagingMode
  | "SCAVENGE_CARCASS"
  | "EAT_PRESERVED"
  | "DRINK"
  | "FLEE_HIDE"
  | "BUILD_SHELTER"
  | "PRESERVE_FOOD"
  | "LEARN_CRAFT"
  | "MOVE"
  | "REST";

export const DEFAULT_HUMANOID_DRIVE_WEB: DriveWebConfig<HumanoidDriveId> = {
  axes: [
    { id: "A1_ENERGY_CARB", weight: 1.2, power: 1.5, epsilon: 0.12, surplusSlope: 0.2, acuteThreshold: 0.35 },
    { id: "A2_PROTEIN", weight: 1.05, power: 1.4, epsilon: 0.14, surplusSlope: 0.15, acuteThreshold: 0.35 },
    { id: "A3_LIPID", weight: 1.35, power: 1.75, epsilon: 0.1, surplusSlope: 0.22, acuteThreshold: 0.38 },
    { id: "A4_HYDRATION", weight: 1.45, power: 1.85, epsilon: 0.1, surplusSlope: 0.1, acuteThreshold: 0.35 },
    { id: "A5_SAFETY_THERMAL", weight: 1.55, power: 1.9, epsilon: 0.09, surplusSlope: 0.2, acuteThreshold: 0.42 },
    { id: "A6_REPRODUCTION", weight: 0.9, power: 1.2, epsilon: 0.2, surplusSlope: 0.25, acuteThreshold: 0.45 },
    { id: "A7_KIN_OFFSPRING", weight: 1.15, power: 1.4, epsilon: 0.15, surplusSlope: 0.2, acuteThreshold: 0.4 },
    { id: "H8_COMFORT", weight: 1.15, power: 1.25, epsilon: 0.18, surplusSlope: 0.45, acuteThreshold: 0.3 },
    { id: "H9_BELONGING_RECIPROCITY", weight: 0.9, power: 1.2, epsilon: 0.18, surplusSlope: 0.25, acuteThreshold: 0.35 },
    { id: "H10_PARTNER_VALUE", weight: 0.95, power: 1.25, epsilon: 0.18, surplusSlope: 0.3, acuteThreshold: 0.35 },
    { id: "H11_WORLD_MODEL", weight: 0.9, power: 1.15, epsilon: 0.2, surplusSlope: 0.35, acuteThreshold: 0.35 },
  ],
  couplings: [
    // Acute safety suppresses reproduction, signaling, and curiosity; mild cold does not suppress shelter/comfort
    { from: "A5_SAFETY_THERMAL", to: "H8_COMFORT", strength: -0.15 },
    { from: "A5_SAFETY_THERMAL", to: "H11_WORLD_MODEL", strength: -0.35 },
    { from: "A5_SAFETY_THERMAL", to: "A6_REPRODUCTION", strength: -0.45 },
    { from: "A5_SAFETY_THERMAL", to: "H10_PARTNER_VALUE", strength: -0.35 },
    // Acute starvation/dehydration suppresses comfort & curiosity
    { from: "A1_ENERGY_CARB", to: "H8_COMFORT", strength: -0.25 },
    { from: "A1_ENERGY_CARB", to: "H11_WORLD_MODEL", strength: -0.25 },
    { from: "A4_HYDRATION", to: "H8_COMFORT", strength: -0.35 },
    // Dependent kin care amplifies lipid, protein, safety, and comfort/preservation
    { from: "A7_KIN_OFFSPRING", to: "A3_LIPID", strength: 0.3 },
    { from: "A7_KIN_OFFSPRING", to: "A2_PROTEIN", strength: 0.25 },
    { from: "A7_KIN_OFFSPRING", to: "A5_SAFETY_THERMAL", strength: 0.25 },
    { from: "A7_KIN_OFFSPRING", to: "H8_COMFORT", strength: 0.25 },
    // Reproduction amplifies partner value & belonging
    { from: "A6_REPRODUCTION", to: "H10_PARTNER_VALUE", strength: 0.35 },
    { from: "A6_REPRODUCTION", to: "H9_BELONGING_RECIPROCITY", strength: 0.2 },
  ],
};

export interface ForagingBelief {
  attempts: number;
  successes: number;
  estCarb: number;
  estProt: number;
  estLipid: number;
  estCost: number;
  estInjury: number;
  /** Exponential moving prediction error in [0, 1] feeding H11_WORLD_MODEL. */
  predictionError: number;
}

export interface HumanoidNpcProfile {
  /** Obligate per-offspring investment cost (high = gestation/lactation burden; low = lower minimum cost). */
  readonly obligateReproCost: number;
  /** Number of dependent offspring relying on this NPC. */
  readonly dependents?: number;
  /** Initial hunting/tracking skill in [0.1, 1.5]. */
  readonly initialSkill?: number;
  /** Initial tool mastery in [0, 1]. */
  readonly initialToolMastery?: number;
  /** Optional starting lipid multiplier. */
  readonly initialLipidScale?: number;
  /** Preferred ambient comfort temperature (Celsius). */
  readonly comfortTempC?: number;
}

export interface HumanoidNpc {
  readonly id: string;
  readonly numericId: number;
  readonly bandId: number;
  readonly obligateReproCost: number;
  readonly comfortTempC: number;
  cellIdx: number;
  alive: boolean;
  age: number;
  /** Internal conserved physiological pools. */
  carbPool: number;
  protPool: number;
  lipidPool: number;
  waterPool: number;
  bodyProt: number;
  bodyLipid: number;
  /** Preserved food store (smoked/dried — decays 10x slower than raw carcass!). */
  preservedCarb: number;
  preservedProt: number;
  preservedLipid: number;
  /** Health, shelter comfort, embodied skill & tools. */
  health: number;
  shelterLevel: number;
  huntingSkill: number;
  toolMastery: number;
  dependents: number;
  /** Deterministic capture progress accumulators per hunting mode (zero probability rolls!). */
  smallHuntProgress: number;
  largeHuntProgress: number;
  /** Objective Knot history (who shared with whom, witnessed kills, outcomes). */
  knot: Knot;
  /** Empirical world model updated strictly from own outcomes & observed bandmates. */
  beliefs: Record<ForagingMode, ForagingBelief>;
  /** Diagnostics & action accounting. */
  lastAction: HumanoidActionId;
  lastDrives: DriveWebResult<HumanoidDriveId>;
  actionCounts: Record<HumanoidActionId, number>;
  /** Rolling action history for windowed progression analysis. */
  actionLog: HumanoidActionId[];
  sharesGivenCount: number;
  sharesReceivedCount: number;
  largeKillsCount: number;
  smallKillsCount: number;
  proteinToxicityStress: number;
}

export interface HumanoidWorldConfig {
  readonly animalWorld?: AnimalWorldConfig;
  readonly driveWeb?: DriveWebConfig<HumanoidDriveId>;
  readonly profiles?: readonly HumanoidNpcProfile[];
  /** Toggle cooperative surplus carcass sharing across bandmates (default true; false for T4 solitary control). */
  readonly sharingEnabled?: boolean;
  /** Toggle peer imitation & social transmission from witnessed Knot outcomes (default true). */
  readonly imitationEnabled?: boolean;
  /** Preservation decay multiplier relative to raw carcass spoilage (default 0.08 = ~12x slower). */
  readonly preservedSpoilageFactor?: number;
}

export interface HumanoidWorldState {
  readonly animalWorld: AnimalWorldState;
  readonly substrate: SubstrateState;
  readonly driveWeb: DriveWebConfig<HumanoidDriveId>;
  readonly npcs: HumanoidNpc[];
  readonly sharingEnabled: boolean;
  readonly imitationEnabled: boolean;
  readonly preservedSpoilageFactor: number;
  /** Cumulative carcass mass spoiled into DOM (diagnostic for T4). */
  totalCarcassMassSpoiled: number;
  /** Cumulative carcass mass shared among bandmates (diagnostic for T4). */
  totalMassShared: number;
}

function emptyHumanoidActions(): Record<HumanoidActionId, number> {
  return {
    GATHER_PLANTS: 0,
    FORAGE_SEEDS: 0,
    HUNT_SMALL: 0,
    HUNT_LARGE: 0,
    SCAVENGE_CARCASS: 0,
    EAT_PRESERVED: 0,
    DRINK: 0,
    FLEE_HIDE: 0,
    BUILD_SHELTER: 0,
    PRESERVE_FOOD: 0,
    LEARN_CRAFT: 0,
    MOVE: 0,
    REST: 0,
  };
}

function createNoviceBeliefs(): Record<ForagingMode, ForagingBelief> {
  // Cautious novice priors: gathering looks safe & familiar; small/large game look costly & uncertain until learned.
  return {
    GATHER_PLANTS: {
      attempts: 5,
      successes: 5,
      estCarb: 0.42,
      estProt: 0.12,
      estLipid: 0.008,
      estCost: 0.04,
      estInjury: 0.0,
      predictionError: 0.12,
    },
    FORAGE_SEEDS: {
      attempts: 3,
      successes: 3,
      estCarb: 0.05,
      estProt: 0.09,
      estLipid: 0.11,
      estCost: 0.06,
      estInjury: 0.0,
      predictionError: 0.22,
    },
    HUNT_SMALL: {
      attempts: 2,
      successes: 0.5,
      estCarb: 0.04,
      estProt: 0.15,
      estLipid: 0.03,
      estCost: 0.16,
      estInjury: 0.03,
      predictionError: 0.48,
    },
    HUNT_LARGE: {
      attempts: 2,
      successes: 0.15,
      estCarb: 0.04,
      estProt: 0.22,
      estLipid: 0.14,
      estCost: 0.34,
      estInjury: 0.18,
      predictionError: 0.68,
    },
  };
}

export function computeHumanoidTotals(npcs: readonly HumanoidNpc[]): ElementalTotals {
  let c = 0;
  let n = 0;
  let p = 0;
  let h2o = 0;
  let oRedox = 0;
  let energy = 0;

  for (const h of npcs) {
    if (!h.alive) continue;
    const carbU = h.carbPool + h.preservedCarb;
    const protU = h.protPool + h.bodyProt + h.preservedProt;
    const lipidU = h.lipidPool + h.bodyLipid + h.preservedLipid;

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
    h2o += h.waterPool + orgH2o;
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

/**
 * Endogenously computes a candidate NPC's partner/ally value strictly from
 * what an observer's objective `Knot` has witnessed (windfalls shared,
 * successful difficult hunts). Zero hardcoded global `statusWeight`!
 */
export function inferPartnerValueFromKnot(observer: HumanoidNpc, candidateId: string): number {
  let score = 0.25; // neutral baseline prior
  for (const ev of observer.knot.events) {
    if (!ev.participants.includes(candidateId)) continue;
    if (ev.kind === "windfall-shared") {
      const detail = ev.detail as { donorId?: string; lipidShared?: number; protShared?: number };
      if (detail.donorId === candidateId) {
        score += 0.22 + 0.8 * (detail.lipidShared ?? 0) + 0.25 * (detail.protShared ?? 0);
      }
    } else if (ev.kind === "hunt-success") {
      const detail = ev.detail as { hunterId?: string; sizeClass?: string };
      if (detail.hunterId === candidateId) {
        score += detail.sizeClass === "large" ? 0.35 : 0.1;
      }
    }
  }
  return score;
}

/**
 * Computes an NPC's mean standing as inferred by its bandmates' own `Knot`s.
 */
export function computeBandStanding(npcs: readonly HumanoidNpc[], targetId: string): number {
  let sum = 0;
  let count = 0;
  for (const obs of npcs) {
    if (!obs.alive || obs.id === targetId) continue;
    sum += inferPartnerValueFromKnot(obs, targetId);
    count += 1;
  }
  return count > 0 ? sum / count : 0.25;
}

/** Spawns a named humanoid colonist in `cellIdx` (used by Epoch 4 human arrival). */
export function spawnHumanoidInCell(
  world: HumanoidWorldState,
  prof: HumanoidNpcProfile,
  cellIdx: number,
  stagger = 0,
): HumanoidNpc {
  const numericId = world.npcs.length + 1;
  const id = `npc-${numericId}`;
  const lipidScale = prof.initialLipidScale ?? 1.0;
  const initMargins: Record<HumanoidDriveId, number> = {
    A1_ENERGY_CARB: 0.7,
    A2_PROTEIN: 0.7,
    A3_LIPID: 0.65,
    A4_HYDRATION: 0.8,
    A5_SAFETY_THERMAL: 0.8,
    A6_REPRODUCTION: 0.65,
    A7_KIN_OFFSPRING: 0.8,
    H8_COMFORT: 0.5,
    H9_BELONGING_RECIPROCITY: 0.6,
    H10_PARTNER_VALUE: 0.6,
    H11_WORLD_MODEL: 0.5,
  };
  const npc: HumanoidNpc = {
    id,
    numericId,
    bandId: 1,
    obligateReproCost: prof.obligateReproCost,
    comfortTempC: prof.comfortTempC ?? 21,
    cellIdx,
    alive: true,
    age: 0,
    carbPool: 0.5,
    protPool: 0.35,
    lipidPool: 0.22 * lipidScale,
    waterPool: 1.8,
    bodyProt: 1.4,
    bodyLipid: 0.32,
    preservedCarb: 0,
    preservedProt: 0,
    preservedLipid: 0,
    health: 1.0,
    shelterLevel: 0.1,
    huntingSkill: prof.initialSkill ?? 0.35,
    toolMastery: prof.initialToolMastery ?? 0.15,
    dependents: prof.dependents ?? 0,
    smallHuntProgress: stagger * 0.6,
    largeHuntProgress: stagger * 0.75,
    knot: createEmptyKnot(id),
    beliefs: createNoviceBeliefs(),
    lastAction: "REST",
    lastDrives: evaluateDriveWeb(world.driveWeb, initMargins),
    actionCounts: emptyHumanoidActions(),
    actionLog: [],
    sharesGivenCount: 0,
    sharesReceivedCount: 0,
    largeKillsCount: 0,
    smallKillsCount: 0,
    proteinToxicityStress: 0,
  };
  world.npcs.push(npc);
  return npc;
}

export function createHumanoidWorld(config: HumanoidWorldConfig = {}): HumanoidWorldState {
  const animalWorld = createAnimalWorld(
    config.animalWorld ?? {
      plantWorld: {
        substrate: { width: 4, height: 4, seed: 101, orbitalPeriodTicks: 120, rotationPeriodTicks: 12 },
        initialPlantsPerCell: 2,
      },
      populations: [
        { spec: DEFAULT_SPECIES.small_herbivore!, count: 10 },
        { spec: DEFAULT_SPECIES.large_herbivore!, count: 6 },
        { spec: DEFAULT_SPECIES.predator!, count: 1 },
      ],
    },
  );
  const substrate = animalWorld.substrate;
  const driveWeb = config.driveWeb ?? DEFAULT_HUMANOID_DRIVE_WEB;
  const rng = createRng(substrate.config.seed).child("drive-web-humanoids");

  const profiles: readonly HumanoidNpcProfile[] = config.profiles ?? [
    { obligateReproCost: 1.35, dependents: 1, initialSkill: 0.35, initialToolMastery: 0.15 },
    { obligateReproCost: 1.35, dependents: 1, initialSkill: 0.35, initialToolMastery: 0.15 },
    { obligateReproCost: 1.35, dependents: 0, initialSkill: 0.35, initialToolMastery: 0.15 },
    { obligateReproCost: 0.4, dependents: 0, initialSkill: 0.35, initialToolMastery: 0.15 },
    { obligateReproCost: 0.4, dependents: 0, initialSkill: 0.35, initialToolMastery: 0.15 },
    { obligateReproCost: 0.4, dependents: 0, initialSkill: 0.35, initialToolMastery: 0.15 },
  ];

  const initMargins: Record<HumanoidDriveId, number> = {
    A1_ENERGY_CARB: 0.7,
    A2_PROTEIN: 0.7,
    A3_LIPID: 0.65,
    A4_HYDRATION: 0.8,
    A5_SAFETY_THERMAL: 0.8,
    A6_REPRODUCTION: 0.65,
    A7_KIN_OFFSPRING: 0.8,
    H8_COMFORT: 0.5,
    H9_BELONGING_RECIPROCITY: 0.6,
    H10_PARTNER_VALUE: 0.6,
    H11_WORLD_MODEL: 0.5,
  };

  const npcs: HumanoidNpc[] = [];
  for (let i = 0; i < profiles.length; i++) {
    const prof = profiles[i]!;
    const numericId = i + 1;
    const id = `npc-${numericId}`;
    const lipidScale = prof.initialLipidScale ?? 1.0;
    let cellIdx = rng.nextInt(0, substrate.size - 1);
    for (let tries = 0; tries < 60 && !isLandCell(substrate, cellIdx); tries++) cellIdx = rng.nextInt(0, substrate.size - 1);
    const stagger = i / Math.max(1, profiles.length);

    npcs.push({
      id,
      numericId,
      bandId: 1,
      obligateReproCost: prof.obligateReproCost,
      comfortTempC: prof.comfortTempC ?? 21,
      cellIdx,
      alive: true,
      age: 0,
      carbPool: 0.5,
      protPool: 0.35,
      lipidPool: 0.22 * lipidScale,
      waterPool: 1.8,
      bodyProt: 1.4,
      bodyLipid: 0.32,
      preservedCarb: 0,
      preservedProt: 0,
      preservedLipid: 0,
      health: 1.0,
      shelterLevel: 0.1,
      huntingSkill: prof.initialSkill ?? 0.35,
      toolMastery: prof.initialToolMastery ?? 0.15,
      dependents: prof.dependents ?? 0,
      smallHuntProgress: stagger * 0.6,
      largeHuntProgress: stagger * 0.75,
      knot: createEmptyKnot(id),
      beliefs: createNoviceBeliefs(),
      lastAction: "REST",
      lastDrives: evaluateDriveWeb(driveWeb, initMargins),
      actionCounts: emptyHumanoidActions(),
      actionLog: [],
      sharesGivenCount: 0,
      sharesReceivedCount: 0,
      largeKillsCount: 0,
      smallKillsCount: 0,
      proteinToxicityStress: 0,
    });
  }

  // Re-anchor substrate ledger to include Substrate + Plants + Animals + Carcasses + Humanoids.
  const livingAll = addTotals(
    addTotals(
      computePlantTotals(animalWorld.plantWorld.plants),
      computeAnimalAndCarcassTotals(animalWorld.animals, animalWorld.carcasses),
    ),
    computeHumanoidTotals(npcs),
  );
  const combinedInit = computeSubstrateTotals(substrate, livingAll);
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
    animalWorld,
    substrate,
    driveWeb,
    npcs,
    sharingEnabled: config.sharingEnabled ?? true,
    imitationEnabled: config.imitationEnabled ?? true,
    preservedSpoilageFactor: config.preservedSpoilageFactor ?? 0.08,
    totalCarcassMassSpoiled: 0,
    totalMassShared: 0,
  };
}

function killHumanoidToCarcass(world: HumanoidWorldState, h: HumanoidNpc): void {
  const c = h.cellIdx;
  const sub = world.substrate;
  sub.h2oSoil[c] = sub.h2oSoil[c]! + h.waterPool;
  // Preserved food left at cell enters DOM cleanly upon abandonment/death.
  sub.domCarb[c] = sub.domCarb[c]! + h.preservedCarb;
  sub.domProt[c] = sub.domProt[c]! + h.preservedProt;
  sub.domLipid[c] = sub.domLipid[c]! + h.preservedLipid;

  world.animalWorld.carcasses.push({
    id: world.animalWorld.nextCarcassId++,
    cellIdx: c,
    sourceSizeClass: "large",
    carb: h.carbPool,
    prot: h.protPool + h.bodyProt,
    lipid: h.lipidPool + h.bodyLipid,
    freshness: 1.0,
  });

  h.carbPool = 0;
  h.protPool = 0;
  h.lipidPool = 0;
  h.waterPool = 0;
  h.bodyProt = 0;
  h.bodyLipid = 0;
  h.preservedCarb = 0;
  h.preservedProt = 0;
  h.preservedLipid = 0;
  h.alive = false;
}

function assimilateHumanoidFood(
  h: HumanoidNpc,
  sub: SubstrateState,
  carb: number,
  prot: number,
  lipid: number,
  eff = 0.85,
): void {
  const c = h.cellIdx;
  h.carbPool += carb * eff;
  h.protPool += prot * eff;
  h.lipidPool += lipid * eff;
  sub.domCarb[c] = sub.domCarb[c]! + carb * (1 - eff);
  sub.domProt[c] = sub.domProt[c]! + prot * (1 - eff);
  sub.domLipid[c] = sub.domLipid[c]! + lipid * (1 - eff);
}

function burnHumanoidEnergy(h: HumanoidNpc, sub: SubstrateState, energyCost: number): number {
  let rem = Math.max(0, energyCost);
  const c = h.cellIdx;
  let paid = 0;

  // 1. Carb
  if (rem > 0 && h.carbPool > 0 && sub.o2[c]! > 0) {
    const use = Math.min(rem / STOICHIOMETRY.E_PER_CARB, h.carbPool, sub.o2[c]! / STOICHIOMETRY.O2_PER_CARB);
    h.carbPool -= use;
    sub.o2[c] = sub.o2[c]! - use * STOICHIOMETRY.O2_PER_CARB;
    sub.co2[c] = sub.co2[c]! + use * STOICHIOMETRY.C_PER_CARB;
    sub.h2oSoil[c] = sub.h2oSoil[c]! + use * STOICHIOMETRY.H2O_PER_CARB;
    const e = use * STOICHIOMETRY.E_PER_CARB;
    sub.ledger.cumulativeHeatDissipated += e;
    paid += e;
    rem -= e;
  }

  // 2. Lipid
  if (rem > 0 && h.lipidPool > 0 && sub.o2[c]! > 0) {
    const use = Math.min(rem / STOICHIOMETRY.E_PER_LIPID, h.lipidPool, sub.o2[c]! / STOICHIOMETRY.O2_PER_LIPID);
    h.lipidPool -= use;
    sub.o2[c] = sub.o2[c]! - use * STOICHIOMETRY.O2_PER_LIPID;
    sub.co2[c] = sub.co2[c]! + use * STOICHIOMETRY.C_PER_LIPID;
    sub.h2oSoil[c] = sub.h2oSoil[c]! + use * STOICHIOMETRY.H2O_PER_LIPID;
    const e = use * STOICHIOMETRY.E_PER_LIPID;
    sub.ledger.cumulativeHeatDissipated += e;
    paid += e;
    rem -= e;
  }

  // 3. Lean protein (with rabbit-starvation penalty if lipid-depleted)
  if (rem > 0 && h.protPool > 0 && sub.o2[c]! > 0) {
    const use = Math.min(rem / STOICHIOMETRY.E_PER_PROT, h.protPool, sub.o2[c]! / STOICHIOMETRY.O2_PER_PROT);
    h.protPool -= use;
    sub.o2[c] = sub.o2[c]! - use * STOICHIOMETRY.O2_PER_PROT;
    sub.co2[c] = sub.co2[c]! + use * STOICHIOMETRY.C_PER_PROT;
    sub.h2oSoil[c] = sub.h2oSoil[c]! + use * STOICHIOMETRY.H2O_PER_PROT;
    sub.n[c] = sub.n[c]! + use * STOICHIOMETRY.N_PER_PROT;
    sub.p[c] = sub.p[c]! + use * STOICHIOMETRY.P_PER_PROT;
    const e = use * STOICHIOMETRY.E_PER_PROT;
    sub.ledger.cumulativeHeatDissipated += e;
    paid += e;
    rem -= e;

    if (h.lipidPool < 0.08) {
      h.proteinToxicityStress += use * 2.5;
      h.health = Math.max(0, h.health - use * 0.45);
    }
  }

  return paid;
}

function updateBelief(
  belief: ForagingBelief,
  succeeded: boolean,
  obsCarb: number,
  obsProt: number,
  obsLipid: number,
  obsCost: number,
  obsInjury: number,
): void {
  const alpha = 0.25;
  const expectedVal = belief.estCarb + belief.estProt + belief.estLipid * 2;
  const observedVal = obsCarb + obsProt + obsLipid * 2;
  const err = clamp01(Math.abs(observedVal - expectedVal) / Math.max(0.15, expectedVal + observedVal));

  belief.attempts += 1;
  if (succeeded) belief.successes += 1;
  belief.estCarb = (1 - alpha) * belief.estCarb + alpha * obsCarb;
  belief.estProt = (1 - alpha) * belief.estProt + alpha * obsProt;
  belief.estLipid = (1 - alpha) * belief.estLipid + alpha * obsLipid;
  belief.estCost = (1 - alpha) * belief.estCost + alpha * obsCost;
  belief.estInjury = (1 - alpha) * belief.estInjury + alpha * obsInjury;
  belief.predictionError = (1 - alpha) * belief.predictionError + alpha * err;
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

/**
 * Distributes surplus meat & fat from a fresh carcass across bandmates when
 * `sharingEnabled` is true (zero mass created or lost), recording objective
 * `windfall-shared` events in donor and recipient `Knot`s.
 */
function shareCarcassWindfall(
  world: HumanoidWorldState,
  donor: HumanoidNpc,
  carcass: CarcassEntity,
): void {
  if (!world.sharingEnabled) return;
  const recipients = world.npcs.filter((o) => o.alive && o.id !== donor.id && o.bandId === donor.bandId);
  if (recipients.length === 0) return;

  // Share up to 75% of remaining carcass (which would otherwise spoil in DOM!) across bandmates.
  const shareFrac = 0.75;
  const totalCarb = carcass.carb * shareFrac;
  const totalProt = carcass.prot * shareFrac;
  const totalLipid = carcass.lipid * shareFrac;
  if (totalCarb + totalProt + totalLipid < 0.02) return;

  carcass.carb -= totalCarb;
  carcass.prot -= totalProt;
  carcass.lipid -= totalLipid;

  // Weight shares toward hungrier/lipid-needing bandmates (variance pooling!).
  const weights = recipients.map((r) => 0.3 + Math.max(0, 0.5 - r.lipidPool) * 2.5 + Math.max(0, 0.6 - r.carbPool));
  const wSum = weights.reduce((s, w) => s + w, 0);
  const tick = world.substrate.tick;

  let sharedMassTotal = 0;
  for (let i = 0; i < recipients.length; i++) {
    const r = recipients[i]!;
    const frac = weights[i]! / Math.max(1e-9, wSum);
    const sc = totalCarb * frac;
    const sp = totalProt * frac;
    const sl = totalLipid * frac;
    assimilateHumanoidFood(r, world.substrate, sc, sp, sl);
    r.sharesReceivedCount += 1;
    sharedMassTotal += sc + sp + sl * STOICHIOMETRY.C_PER_LIPID;

    const ev = {
      at: tick,
      kind: "windfall-shared",
      participants: [donor.id, r.id],
      detail: { donorId: donor.id, recipientId: r.id, protShared: sp, lipidShared: sl },
    };
    r.knot = recordEvent(r.knot, ev);
    donor.knot = recordEvent(donor.knot, ev);
  }

  donor.sharesGivenCount += 1;
  world.totalMassShared += sharedMassTotal;
}

/**
 * Advances the complete 4-tier Substrate + Plant + Animal + Humanoid NPC world
 * by one deterministic tick.
 */
export function stepHumanoidWorld(world: HumanoidWorldState): void {
  const aw = world.animalWorld;
  const sub = world.substrate;
  const { width, height } = sub.config;
  const tick = sub.tick;
  // Physical rule: people cannot stand on open water; strand-relocate to nearest shore.
  for (const n of world.npcs) {
    if (n.alive && !isLandCell(sub, n.cellIdx)) (n as { cellIdx: number }).cellIdx = nearestLandCell(sub, n.cellIdx);
  }

  // Build spatial lookup tables.
  const plantsByCell: PlantEntity[][] = Array.from({ length: sub.size }, () => []);
  for (const pl of aw.plantWorld.plants) {
    if (pl.alive) plantsByCell[pl.cellIdx]!.push(pl);
  }
  const animalsByCell: AnimalEntity[][] = Array.from({ length: sub.size }, () => []);
  for (const a of aw.animals) {
    if (a.alive) animalsByCell[a.cellIdx]!.push(a);
  }
  const carcassesByCell: CarcassEntity[][] = Array.from({ length: sub.size }, () => []);
  for (const car of aw.carcasses) {
    if (car.carb + car.prot + car.lipid > 1e-7) carcassesByCell[car.cellIdx]!.push(car);
  }

  // Precompute endogenous band standing from every bandmate's Knot.
  const standings = new Map<string, number>();
  let maxStanding = 0.25;
  for (const h of world.npcs) {
    if (!h.alive) continue;
    const st = computeBandStanding(world.npcs, h.id);
    standings.set(h.id, st);
    if (st > maxStanding) maxStanding = st;
  }

  // Precompute global prey availability (NPCs can range to hunt or forage in nearby cells).
  const livingSmallPrey = aw.animals.filter((a) => a.alive && !a.spec.isPredator && a.spec.sizeClass === "small");
  const livingLargePrey = aw.animals.filter((a) => a.alive && !a.spec.isPredator && a.spec.sizeClass === "large");
  const livingBandCount = world.npcs.filter((h) => h.alive).length;

  for (const h of world.npcs) {
    if (!h.alive) continue;
    h.age += 1;
    const c = h.cellIdx;
    const temp = sub.temperatureC[c]! + aw.temperatureOffsetC;
    const coldDelta = Math.max(0, h.comfortTempC - temp);
    const effectiveExposure = coldDelta * (1 - 0.65 * h.shelterLevel);

    // Count nearby predators for A5_SAFETY_THERMAL.
    let nearbyPredators = 0;
    for (const nCell of neighborCells(c, width, height, sub)) {
      const weight = nCell === c ? 1.0 : 0.4;
      for (const a of animalsByCell[nCell]!) {
        if (a.alive && a.spec.isPredator) nearbyPredators += weight;
      }
    }

    // Biological margins (A1-A7).
    const targetCarb = 0.7;
    const targetProt = 0.45;
    // Higher obligate investment (gestation/lactation) raises lipid buffer requirement!
    const targetLipid = 0.28 + 0.14 * h.obligateReproCost;
    const targetWater = 1.9;

    const mCarb = clamp01(h.carbPool / targetCarb);
    const mProt = clamp01(h.protPool / targetProt);
    const mLipid = clamp01(h.lipidPool / targetLipid);
    const mWater = clamp01(h.waterPool / targetWater);

    const predatorPenalty = Math.min(0.75, nearbyPredators * 0.45);
    const thermalPenalty = Math.min(0.45, effectiveExposure / 24);
    const injuryPenalty = (1 - h.health) * 0.5;
    const mSafety = clamp01(1 - predatorPenalty - thermalPenalty - injuryPenalty);

    // Obligate reproductive cost shapes strategy cleanly:
    // High obligate cost -> higher vulnerability/lipid sensitivity & higher kin/reliability priority.
    // Low obligate cost -> stronger H10_PARTNER_VALUE pressure when standing lags bandmates.
    const reproSurplus = clamp01(Math.min(mCarb, mProt, mLipid));
    const mRepro = clamp01(1 - 0.8 * reproSurplus);
    const mKin =
      h.dependents > 0
        ? clamp01(1 - 0.45 * h.dependents * (1 - Math.min(mCarb, mLipid, h.shelterLevel + 0.3)))
        : clamp01(1 - 0.12 * Math.max(0, h.obligateReproCost - 0.8));

    // Social-cognitive margins (H8-H11).
    const preservedEnergy = h.preservedCarb + h.preservedProt + h.preservedLipid * STOICHIOMETRY.C_PER_LIPID;
    const mComfort = clamp01(0.55 * h.shelterLevel + 0.45 * clamp01(preservedEnergy / 0.8));

    const reciprocityBalance = h.sharesGivenCount - h.sharesReceivedCount * 0.7;
    const mBelonging = world.sharingEnabled
      ? clamp01(0.45 + 0.15 * reciprocityBalance)
      : 0.9;

    // Endogenous partner-value margin: low-obligate-cost strategists feel stronger competitive
    // pressure to demonstrate public competence (Trivers 1972 investment asymmetry).
    const myStanding = standings.get(h.id) ?? 0.25;
    const standingRatio = clamp01(myStanding / Math.max(0.25, maxStanding * 1.15));
    const investmentAsymmetry = clamp01(1.3 - 0.65 * h.obligateReproCost); // ~1.04 at cost 0.4 vs ~0.42 at cost 1.35
    const mPartnerVal = clamp01(1 - (1 - standingRatio) * investmentAsymmetry);

    const meanPredErr =
      (h.beliefs.GATHER_PLANTS.predictionError +
        h.beliefs.FORAGE_SEEDS.predictionError +
        h.beliefs.HUNT_SMALL.predictionError +
        h.beliefs.HUNT_LARGE.predictionError) /
      4;
    const mWorldModel = clamp01(1 - meanPredErr * 1.25 - (1 - h.toolMastery) * 0.35);

    const drives = evaluateDriveWeb(world.driveWeb, {
      A1_ENERGY_CARB: mCarb,
      A2_PROTEIN: mProt,
      A3_LIPID: mLipid,
      A4_HYDRATION: mWater,
      A5_SAFETY_THERMAL: mSafety,
      A6_REPRODUCTION: mRepro,
      A7_KIN_OFFSPRING: mKin,
      H8_COMFORT: mComfort,
      H9_BELONGING_RECIPROCITY: mBelonging,
      H10_PARTNER_VALUE: mPartnerVal,
      H11_WORLD_MODEL: mWorldModel,
    });
    h.lastDrives = drives;
    const u = drives.urgencies;

    // Risk-sensitive foraging shift (Stephens 1981): when internal lipid/energy drops
    // below survival margin, safe low-lipid gathering cannot cross threshold -> boosts high-variance targets.
    const survivalMargin = Math.min(mCarb, mLipid);
    const riskSeekingBonus = survivalMargin < 0.35 ? (0.35 - survivalMargin) * 1.1 : 0;

    // Local resource availability.
    let localLeaves = 0;
    let localSeeds = 0;
    for (const pl of plantsByCell[c]!) {
      if (!pl.alive) continue;
      localLeaves += pl.leavesCarb + pl.leavesProt;
      localSeeds += pl.seedLipid + pl.seedProt;
    }
    const localCarcass = carcassesByCell[c]!.find((k) => k.freshness > 0.08 && k.carb + k.prot + k.lipid > 0.02);

    // Helper: evaluate any foraging mode strictly via NPC's own empirical world model!
    const scoreForagingMode = (
      mode: ForagingMode,
      available: boolean,
      publicWindfallVisibility: number,
      sharingFactor: number,
    ): number => {
      if (!available) return -Infinity;
      const b = h.beliefs[mode];
      const effSkill = h.huntingSkill + 0.85 * h.toolMastery;
      const skillMod =
        mode === "HUNT_LARGE"
          ? clamp01(effSkill / 1.25)
          : mode === "HUNT_SMALL"
            ? clamp01(effSkill / 0.9)
            : 1.0;

      // Expected personal return from empirical belief scaled by actual skill capability.
      const variancePenalty =
        mode === "HUNT_LARGE"
          ? world.sharingEnabled
            ? 0.12 // sharing band pools dry-streak variance
            : 0.85 // solitary hunter suffers severe dry-streak & spoilage risk
          : mode === "HUNT_SMALL"
            ? 0.08
            : 0.0;

      const returnMultiplier =
        mode === "HUNT_LARGE"
          ? 0.12 + 1.05 * skillMod * skillMod
          : mode === "HUNT_SMALL"
            ? 0.25 + 0.85 * skillMod
            : 1.0;

      const foodVal =
        (u.A1_ENERGY_CARB * (b.estCarb / targetCarb) +
          u.A2_PROTEIN * (b.estProt / targetProt) +
          u.A3_LIPID * (b.estLipid / targetLipid) * 1.1) *
        returnMultiplier;

      // Endogenous social payoff (only exists when sharing/witnessing is active; scales with skill & low obligate cost).
      const signalingGain = clamp01(1.35 - 0.7 * h.obligateReproCost);
      const socialVal =
        world.sharingEnabled
          ? (u.H10_PARTNER_VALUE * publicWindfallVisibility * signalingGain +
              u.H9_BELONGING_RECIPROCITY * sharingFactor) *
            returnMultiplier
          : 0;

      // World-model exploration bonus for uncertain modes when not acutely threatened & moderately skilled.
      const exploreVal =
        u.H11_WORLD_MODEL *
        (1 / Math.sqrt(1 + b.attempts)) *
        0.16 *
        (drives.regimes.A5_SAFETY_THERMAL === "surplus" ? 1 : 0.1) *
        (mode === "HUNT_LARGE" ? skillMod : 1.0);

      // High obligate investment + dependents magnifies physical injury & variance cost
      // (protecting gestation/lactation/dependents from dangerous large-game pursuits).
      const riskAversionScale = 0.45 + 0.95 * h.obligateReproCost + 0.35 * h.dependents;
      const injuryRiskCost =
        b.estInjury * (1 - 0.55 * h.toolMastery) * (0.7 + u.A5_SAFETY_THERMAL + 0.5 * u.A7_KIN_OFFSPRING) * riskAversionScale;

      return (
        foodVal +
        socialVal +
        exploreVal +
        (mode === "HUNT_LARGE" ? riskSeekingBonus * (world.sharingEnabled ? 0.75 * skillMod : 0.15) : 0) -
        b.estCost * (1 - 0.35 * h.toolMastery) -
        injuryRiskCost -
        variancePenalty * riskAversionScale
      );
    };

    const scores: { action: HumanoidActionId; value: number; targetCell?: number }[] = [];

    // 1. GATHER_PLANTS
    if (localLeaves > 0.05) {
      scores.push({ action: "GATHER_PLANTS", value: scoreForagingMode("GATHER_PLANTS", true, 0.04, 0.05) });
    }
    // 2. FORAGE_SEEDS
    if (localSeeds > 0.01) {
      scores.push({ action: "FORAGE_SEEDS", value: scoreForagingMode("FORAGE_SEEDS", true, 0.06, 0.08) });
    }
    // 3. HUNT_SMALL
    if (livingSmallPrey.length > 0) {
      scores.push({ action: "HUNT_SMALL", value: scoreForagingMode("HUNT_SMALL", true, 0.22, 0.18) });
    }
    // 4. HUNT_LARGE
    if (livingLargePrey.length > 0) {
      scores.push({ action: "HUNT_LARGE", value: scoreForagingMode("HUNT_LARGE", true, 0.95, 0.75) });
    }

    // 5. SCAVENGE_CARCASS
    if (localCarcass) {
      const avail = localCarcass.carb + localCarcass.prot + localCarcass.lipid * 2;
      const bite = Math.min(0.45, avail);
      const frac = bite / Math.max(1e-6, avail);
      const val =
        u.A1_ENERGY_CARB * ((localCarcass.carb * frac + localCarcass.lipid * frac * 1.5) / targetCarb) +
        u.A2_PROTEIN * ((localCarcass.prot * frac) / targetProt) +
        u.A3_LIPID * ((localCarcass.lipid * frac) / targetLipid) -
        0.04;
      scores.push({ action: "SCAVENGE_CARCASS", value: val });
    }

    // 6. EAT_PRESERVED (comfort buffer during lean periods!)
    if (preservedEnergy > 0.04 && Math.min(mCarb, mLipid, mProt) < 0.75) {
      const frac = Math.min(1, 0.45 / Math.max(1e-6, preservedEnergy));
      const val =
        u.A1_ENERGY_CARB * ((h.preservedCarb * frac + h.preservedLipid * frac * 1.5) / targetCarb) +
        u.A2_PROTEIN * ((h.preservedProt * frac) / targetProt) +
        u.A3_LIPID * ((h.preservedLipid * frac) / targetLipid) -
        0.02;
      scores.push({ action: "EAT_PRESERVED", value: val });
    }

    // 7. DRINK
    if (sub.h2oSoil[c]! > 0.2 && mWater < 0.92) {
      const gainW = Math.min(targetWater - h.waterPool, sub.h2oSoil[c]! * 0.25, 0.7);
      scores.push({ action: "DRINK", value: u.A4_HYDRATION * (gainW / targetWater) - 0.02 });
    }

    // 8. FLEE_HIDE (acute safety)
    if (nearbyPredators > 0) {
      scores.push({
        action: "FLEE_HIDE",
        value: u.A5_SAFETY_THERMAL * Math.min(0.8, nearbyPredators * 0.5) - 0.05,
      });
    }

    // 9. BUILD_SHELTER (comfort & thermal control)
    if (h.shelterLevel < 0.95) {
      const thermalGap = Math.max(0.15, (coldDelta * 0.65 * (0.95 - h.shelterLevel)) / 14);
      const comfortVal = (u.H8_COMFORT * (0.95 - h.shelterLevel) * 0.85 + u.A5_SAFETY_THERMAL * thermalGap * 0.45);
      const predMod = nearbyPredators > 0 ? 0.15 : 1.0;
      scores.push({ action: "BUILD_SHELTER", value: comfortVal * predMod - 0.05 });
    }

    // 10. PRESERVE_FOOD (smoke/dry fresh carcass into low-spoilage preserved store!)
    if (localCarcass && preservedEnergy < 1.2) {
      const avail = localCarcass.carb + localCarcass.prot + localCarcass.lipid * 2;
      const saveAmount = Math.min(0.6, avail);
      scores.push({
        action: "PRESERVE_FOOD",
        value: u.H8_COMFORT * (saveAmount / 0.8) * 1.05 - 0.06,
      });
    }

    // 11. LEARN_CRAFT (world-modeling, tracking, tool mastery & peer imitation!)
    if (h.toolMastery < 0.95 && drives.regimes.A5_SAFETY_THERMAL === "surplus") {
      const masteryGap = 0.95 - h.toolMastery;
      scores.push({
        action: "LEARN_CRAFT",
        value: u.H11_WORLD_MODEL * (0.35 + 0.75 * masteryGap) - 0.06,
      });
    }

    // 12. MOVE toward a strictly better neighboring patch (differential value: neighbor - current!)
    const curPred = animalsByCell[c]!.filter((a) => a.alive && a.spec.isPredator).length;
    const currentAttr =
      u.A1_ENERGY_CARB * Math.min(1, localLeaves / 1.2) * 0.45 +
      u.A3_LIPID * Math.min(1, localSeeds / 0.25) * 0.7 +
      u.A4_HYDRATION * Math.min(1, sub.h2oSoil[c]! / 4.0) * 0.3 -
      u.A5_SAFETY_THERMAL * curPred * 1.1;

    let bestNeighbor = c;
    let bestMove = -Infinity;
    for (const nCell of neighborCells(c, width, height, sub)) {
      if (nCell === c) continue;
      let nLeaves = 0;
      let nSeeds = 0;
      for (const pl of plantsByCell[nCell]!) {
        if (!pl.alive) continue;
        nLeaves += pl.leavesCarb + pl.leavesProt;
        nSeeds += pl.seedLipid;
      }
      const nPred = animalsByCell[nCell]!.filter((a) => a.alive && a.spec.isPredator).length;
      const neighborAttr =
        u.A1_ENERGY_CARB * Math.min(1, nLeaves / 1.2) * 0.45 +
        u.A3_LIPID * Math.min(1, nSeeds / 0.25) * 0.7 +
        u.A4_HYDRATION * Math.min(1, sub.h2oSoil[nCell]! / 4.0) * 0.3 -
        u.A5_SAFETY_THERMAL * nPred * 1.1;
      const moveVal = neighborAttr - currentAttr - 0.16;
      if (moveVal > bestMove) {
        bestMove = moveVal;
        bestNeighbor = nCell;
      }
    }
    if (bestNeighbor !== c) {
      scores.push({ action: "MOVE", value: bestMove, targetCell: bestNeighbor });
    }

    // 13. REST
    scores.push({ action: "REST", value: 0.01 });

    // Deterministic argmax
    let chosen = scores[0]!;
    for (let i = 1; i < scores.length; i++) {
      if (scores[i]!.value > chosen.value) {
        chosen = scores[i]!;
      }
    }

    h.lastAction = chosen.action;
    h.actionCounts[chosen.action] += 1;
    h.actionLog.push(chosen.action);

    // Execute chosen action (100% conserved!).
    let activityEnergy = 0.02;
    switch (chosen.action) {
      case "GATHER_PLANTS": {
        activityEnergy = 0.032;
        const pl = plantsByCell[c]!.find((p) => p.alive && p.leavesCarb + p.leavesProt > 0.02);
        let gotCarb = 0;
        let gotProt = 0;
        if (pl) {
          const defFactor = 1 / (1 + 0.7 * (pl.defenseCarb + pl.defenseProt * 1.5));
          gotCarb = Math.min(0.42, pl.leavesCarb * 0.26) * defFactor;
          gotProt = Math.min(0.16, pl.leavesProt * 0.26) * defFactor;
          pl.leavesCarb -= gotCarb;
          pl.leavesProt -= gotProt;
          pl.damageCue = clamp01(pl.damageCue + 0.18);
          assimilateHumanoidFood(h, sub, gotCarb, gotProt, 0);
        }
        updateBelief(h.beliefs.GATHER_PLANTS, gotCarb + gotProt > 0.02, gotCarb, gotProt, 0, activityEnergy, 0);
        break;
      }
      case "FORAGE_SEEDS": {
        activityEnergy = 0.04;
        let bestPl: PlantEntity | undefined;
        for (const pl of plantsByCell[c]!) {
          if (pl.alive && (!bestPl || pl.seedLipid > bestPl.seedLipid)) bestPl = pl;
        }
        let gotLipid = 0;
        let gotProt = 0;
        if (bestPl && bestPl.seedLipid + bestPl.seedProt > 0) {
          gotLipid = Math.min(0.2, bestPl.seedLipid * 0.65);
          gotProt = Math.min(0.1, bestPl.seedProt * 0.65);
          bestPl.seedLipid -= gotLipid;
          bestPl.seedProt -= gotProt;
          assimilateHumanoidFood(h, sub, 0, gotProt, gotLipid);
        }
        updateBelief(h.beliefs.FORAGE_SEEDS, gotLipid + gotProt > 0.005, 0, gotProt, gotLipid, activityEnergy, 0);
        break;
      }
      case "HUNT_SMALL": {
        activityEnergy = 0.055;
        const prey = livingSmallPrey.find((a) => a.alive);
        const effSkill = h.huntingSkill + 0.65 * h.toolMastery;
        const catchRate = Math.min(0.95, 0.38 + 0.45 * effSkill);
        h.smallHuntProgress += catchRate;
        let gotCarb = 0;
        let gotProt = 0;
        let gotLipid = 0;
        let succeeded = false;
        if (prey && h.smallHuntProgress >= 1.0) {
          h.smallHuntProgress -= 1.0;
          succeeded = true;
          h.smallKillsCount += 1;
          const car = convertAnimalToCarcass(aw, prey);
          carcassesByCell[car.cellIdx]!.push(car);
          // Small prey is mostly eaten immediately by the hunter (little surplus).
          const frac = 0.85;
          gotCarb = car.carb * frac;
          gotProt = car.prot * frac;
          gotLipid = car.lipid * frac;
          car.carb -= gotCarb;
          car.prot -= gotProt;
          car.lipid -= gotLipid;
          assimilateHumanoidFood(h, sub, gotCarb, gotProt, gotLipid);

          const ev = {
            at: tick,
            kind: "hunt-success",
            participants: [h.id],
            detail: { hunterId: h.id, sizeClass: "small", prot: gotProt, lipid: gotLipid },
          };
          for (const obs of world.npcs) {
            if (obs.alive) obs.knot = recordEvent(obs.knot, ev);
          }
        }
        h.huntingSkill = Math.min(1.4, h.huntingSkill + 0.02);
        updateBelief(h.beliefs.HUNT_SMALL, succeeded, gotCarb, gotProt, gotLipid, activityEnergy, 0.01);
        break;
      }
      case "HUNT_LARGE": {
        activityEnergy = 0.085;
        const prey = livingLargePrey.find((a) => a.alive);
        const effSkill = h.huntingSkill + 0.75 * h.toolMastery;
        // Cooperative band tracking & driving boosts capture rate when sharing/band is active!
        const coopBoost = world.sharingEnabled ? Math.min(0.28, 0.05 * Math.max(0, livingBandCount - 1)) : 0;
        const catchRate = Math.min(0.85, 0.14 + 0.34 * effSkill + coopBoost);
        h.largeHuntProgress += catchRate;

        let gotCarb = 0;
        let gotProt = 0;
        let gotLipid = 0;
        let succeeded = false;
        let injury = 0;

        if (prey && h.largeHuntProgress >= 1.0) {
          h.largeHuntProgress -= 1.0;
          succeeded = true;
          h.largeKillsCount += 1;
          const car = convertAnimalToCarcass(aw, prey);
          // Place kill at hunter's camp/cell for processing/sharing/preservation (conserved transfer).
          (car as { cellIdx: number }).cellIdx = c;
          carcassesByCell[c]!.push(car);

          // Personal immediate meal capped by stomach capacity; remainder is windfall surplus!
          const avail = car.carb + car.prot + car.lipid * STOICHIOMETRY.C_PER_LIPID;
          const personalCap = 0.65;
          const frac = Math.min(1, personalCap / Math.max(1e-6, avail));
          gotCarb = car.carb * frac;
          gotProt = car.prot * frac;
          gotLipid = car.lipid * frac;
          car.carb -= gotCarb;
          car.prot -= gotProt;
          car.lipid -= gotLipid;
          assimilateHumanoidFood(h, sub, gotCarb, gotProt, gotLipid);

          const ev = {
            at: tick,
            kind: "hunt-success",
            participants: [h.id],
            detail: { hunterId: h.id, sizeClass: "large", prot: gotProt, lipid: gotLipid },
          };
          for (const obs of world.npcs) {
            if (obs.alive) obs.knot = recordEvent(obs.knot, ev);
          }

          // Surplus beyond personal capacity is shared with bandmates (if sharingEnabled) —
          // otherwise it sits in the carcass and rots via temperature-dependent spoilage!
          shareCarcassWindfall(world, h, car);
        } else {
          // Failed large-game pursuit carries real physical wear/injury risk (mitigated by tools).
          injury = Math.max(0.01, 0.06 * (1 - 0.55 * h.toolMastery));
          h.health = Math.max(0.1, h.health - injury);
        }

        h.huntingSkill = Math.min(1.4, h.huntingSkill + 0.03);
        updateBelief(h.beliefs.HUNT_LARGE, succeeded, gotCarb, gotProt, gotLipid, activityEnergy, injury);
        break;
      }
      case "SCAVENGE_CARCASS": {
        activityEnergy = 0.03;
        if (localCarcass) {
          const avail = localCarcass.carb + localCarcass.prot + localCarcass.lipid * STOICHIOMETRY.C_PER_LIPID;
          const frac = Math.min(1, 0.45 / Math.max(1e-6, avail));
          const tc = localCarcass.carb * frac;
          const tp = localCarcass.prot * frac;
          const tl = localCarcass.lipid * frac;
          localCarcass.carb -= tc;
          localCarcass.prot -= tp;
          localCarcass.lipid -= tl;
          assimilateHumanoidFood(h, sub, tc, tp, tl);
        }
        break;
      }
      case "EAT_PRESERVED": {
        activityEnergy = 0.015;
        const avail = h.preservedCarb + h.preservedProt + h.preservedLipid * STOICHIOMETRY.C_PER_LIPID;
        if (avail > 0) {
          const frac = Math.min(1, 0.45 / avail);
          const tc = h.preservedCarb * frac;
          const tp = h.preservedProt * frac;
          const tl = h.preservedLipid * frac;
          h.preservedCarb -= tc;
          h.preservedProt -= tp;
          h.preservedLipid -= tl;
          assimilateHumanoidFood(h, sub, tc, tp, tl, 0.9);
        }
        break;
      }
      case "DRINK": {
        activityEnergy = 0.015;
        const takeW = Math.min(targetWater * 1.1 - h.waterPool, sub.h2oSoil[c]! * 0.25, 0.7);
        if (takeW > 0) {
          sub.h2oSoil[c] = sub.h2oSoil[c]! - takeW;
          h.waterPool += takeW;
        }
        break;
      }
      case "FLEE_HIDE": {
        activityEnergy = 0.04;
        let safest = c;
        let minPred = animalsByCell[c]!.filter((a) => a.alive && a.spec.isPredator).length;
        for (const nCell of neighborCells(c, width, height, sub)) {
          const pCount = animalsByCell[nCell]!.filter((a) => a.alive && a.spec.isPredator).length;
          if (pCount < minPred) {
            minPred = pCount;
            safest = nCell;
          }
        }
        h.cellIdx = safest;
        break;
      }
      case "BUILD_SHELTER": {
        activityEnergy = 0.035;
        h.shelterLevel = Math.min(0.95, h.shelterLevel + 0.16);
        break;
      }
      case "PRESERVE_FOOD": {
        activityEnergy = 0.035;
        if (localCarcass) {
          const avail = localCarcass.carb + localCarcass.prot + localCarcass.lipid * STOICHIOMETRY.C_PER_LIPID;
          const frac = Math.min(1, 0.6 / Math.max(1e-6, avail));
          const tc = localCarcass.carb * frac;
          const tp = localCarcass.prot * frac;
          const tl = localCarcass.lipid * frac;
          localCarcass.carb -= tc;
          localCarcass.prot -= tp;
          localCarcass.lipid -= tl;
          h.preservedCarb += tc;
          h.preservedProt += tp;
          h.preservedLipid += tl;
        }
        break;
      }
      case "LEARN_CRAFT": {
        activityEnergy = 0.03;
        // Embodied skill & tool improvement lowers future hunting handling cost & injury risk!
        h.toolMastery = Math.min(0.95, h.toolMastery + 0.1);
        h.huntingSkill = Math.min(1.4, h.huntingSkill + 0.05);
        // Payoff-biased imitation: update own beliefs slightly toward the highest-standing bandmate's empirical beliefs!
        if (world.imitationEnabled) {
          let bestPeer: HumanoidNpc | undefined;
          let bestSt = -1;
          for (const peer of world.npcs) {
            if (!peer.alive || peer.id === h.id) continue;
            const st = standings.get(peer.id) ?? 0;
            if (st > bestSt) {
              bestSt = st;
              bestPeer = peer;
            }
          }
          if (bestPeer) {
            const modes: ForagingMode[] = ["GATHER_PLANTS", "FORAGE_SEEDS", "HUNT_SMALL", "HUNT_LARGE"];
            for (const m of modes) {
              const mine = h.beliefs[m];
              const theirs = bestPeer.beliefs[m];
              mine.estCarb = 0.75 * mine.estCarb + 0.25 * theirs.estCarb;
              mine.estProt = 0.75 * mine.estProt + 0.25 * theirs.estProt;
              mine.estLipid = 0.75 * mine.estLipid + 0.25 * theirs.estLipid;
              mine.estCost = 0.75 * mine.estCost + 0.25 * theirs.estCost;
              mine.estInjury = 0.75 * mine.estInjury + 0.25 * theirs.estInjury;
              mine.predictionError *= 0.85;
            }
          }
        }
        break;
      }
      case "MOVE": {
        activityEnergy = 0.035;
        if (chosen.targetCell !== undefined) {
          h.cellIdx = chosen.targetCell;
          h.shelterLevel = Math.max(0.05, h.shelterLevel * 0.96);
        }
        break;
      }
      case "REST": {
        activityEnergy = 0.015;
        if (h.health < 1.0 && h.protPool > 0.05) {
          h.health = Math.min(1.0, h.health + 0.06);
        }
        break;
      }
    }

    // Slow conserved spoilage on preserved food (~12x slower than raw carcass).
    if (h.preservedCarb + h.preservedProt + h.preservedLipid > 1e-9) {
      const spRate = aw.carcassSpoilageRate * world.preservedSpoilageFactor;
      const sc = h.preservedCarb * spRate;
      const sp = h.preservedProt * spRate;
      const sl = h.preservedLipid * spRate;
      h.preservedCarb -= sc;
      h.preservedProt -= sp;
      h.preservedLipid -= sl;
      sub.domCarb[c] = sub.domCarb[c]! + sc;
      sub.domProt[c] = sub.domProt[c]! + sp;
      sub.domLipid[c] = sub.domLipid[c]! + sl;
    }

    // Basal + thermal + dependent-provisioning respiration (conserved).
    const thermalCost = 0.003 * effectiveExposure;
    const depCost = 0.012 * h.dependents;
    const totalDemand = activityEnergy + thermalCost + depCost;
    const paid = burnHumanoidEnergy(h, sub, totalDemand);

    // Conserved evaporative water loss -> atmospheric vapor.
    const wLoss = Math.min(h.waterPool * 0.2, 0.025 * (1 + Math.max(0, temp - 15) * 0.02));
    h.waterPool -= wLoss;
    sub.h2oVapor[h.cellIdx] = sub.h2oVapor[h.cellIdx]! + wLoss;

    if (chosen.action !== "BUILD_SHELTER") {
      h.shelterLevel = Math.max(0.05, h.shelterLevel - 0.004);
    }

    // Death check (starvation / lethal dehydration / injury) -> conserved carcass.
    if (paid < totalDemand * 0.25 || h.waterPool < 1e-4 || h.health <= 0.05) {
      killHumanoidToCarcass(world, h);
    }
  }

  // Track raw carcass spoilage mass across this tick (diagnostic for T4).
  const domBefore =
    sub.domCarb.reduce((s, v) => s + v, 0) +
    sub.domProt.reduce((s, v) => s + v, 0) +
    sub.domLipid.reduce((s, v) => s + v, 0) * STOICHIOMETRY.C_PER_LIPID;

  // Step animals, carcasses (spoilage -> DOM), plants, and abiotic substrate.
  stepAnimalWorld(aw);

  const domAfter =
    sub.domCarb.reduce((s, v) => s + v, 0) +
    sub.domProt.reduce((s, v) => s + v, 0) +
    sub.domLipid.reduce((s, v) => s + v, 0) * STOICHIOMETRY.C_PER_LIPID;
  if (domAfter > domBefore) {
    world.totalCarcassMassSpoiled += domAfter - domBefore;
  }
}

export function auditHumanoidWorldConservation(
  world: HumanoidWorldState,
  tolerance = 1e-9,
): ConservationAudit {
  const living = addTotals(
    addTotals(
      computePlantTotals(world.animalWorld.plantWorld.plants),
      computeAnimalAndCarcassTotals(world.animalWorld.animals, world.animalWorld.carcasses),
    ),
    computeHumanoidTotals(world.npcs),
  );
  return auditSubstrateConservation(world.substrate, living, tolerance);
}
