/**
 * PROVENANCE: verbatim-logic port from the same source workspace as
 * `@ecology/driveWeb.ts`/`@ecology/substrate.ts`/`@ecology/geology.ts`
 * (see those files' headers) -- `plants.ts`, `exegesis-unified`, branch
 * `drive-web-w1`, commit `79f35e4`. Third module of the `drive-web-w1`
 * world-genesis chain being ported per
 * `docs/design/drive-web-world-integration-plan.md` (option C).
 *
 * The source imports its drive-web engine from a local `./drives.ts`;
 * in this project that engine already exists as `@ecology/driveWeb.ts`
 * (ported earlier, same engine, confirmed identical API:
 * `evaluateDriveWeb`, `clamp01`, `DriveWebConfig`, `DriveWebResult`), so
 * the import below points there instead -- the only change from the
 * source file, a path fix with no logic change.
 *
 * Original header follows, unchanged:
 *
 * Phase W1 — 5-Drive Conserved Plant World on the 6-Pool Chemical Substrate.
 *
 * Plants run the general coupled drive web (`drives.ts`) across five axes:
 *   - P1_LIGHT        : canopy height & leaf-area capture under Beer-Lambert shading
 *   - P2_HYDRATION    : stomatal regulation & root water uptake
 *   - P3_MINERAL      : root N/P scavenging under soil exhaustion
 *   - P4_DEFENSE      : structural (Carb thorns/lignin) & chemical (N alkaloids) defense
 *   - P5_REPRODUCTION : lipid-rich seed/fruit allocation in favorable seasons & surplus
 *
 * Every elemental transfer (C, N, P, H2O, O2-redox) and energy transformation
 * (solar fixation <-> biomass <-> respiration/synthesis heat) is strictly closed
 * and verified to < 1e-9 via `auditPlantWorldConservation`.
 *
 * Strictly deterministic: zero Math.random, zero runtime probability rolls.
 */

import { createRng } from "@core/rng";
import { canopyLight } from "@cosmos/index";
import {
  evaluateDriveWeb,
  clamp01,
  type DriveWebConfig,
  type DriveWebResult,
} from "./driveWeb";
import {
  STOICHIOMETRY,
  auditSubstrateConservation,
  computeSubstrateTotals,
  createSubstrate,
  stepSubstrateAbiotic,
  thermalFactor,
  type ConservationAudit,
  type ElementalTotals,
  type SubstrateConfig,
  type SubstrateState,
  isLandCell,
} from "./substrate";
import type { GuildId } from "./functionalWeb";

export type PlantDriveId =
  | "P1_LIGHT"
  | "P2_HYDRATION"
  | "P3_MINERAL"
  | "P4_DEFENSE"
  | "P5_REPRODUCTION";

export const DEFAULT_PLANT_DRIVE_WEB: DriveWebConfig<PlantDriveId> = {
  axes: [
    { id: "P1_LIGHT", weight: 1.0, power: 1.4, epsilon: 0.12, surplusSlope: 0.25, acuteThreshold: 0.4 },
    { id: "P2_HYDRATION", weight: 1.35, power: 1.8, epsilon: 0.1, surplusSlope: 0.15, acuteThreshold: 0.35 },
    { id: "P3_MINERAL", weight: 1.15, power: 1.5, epsilon: 0.12, surplusSlope: 0.2, acuteThreshold: 0.4 },
    { id: "P4_DEFENSE", weight: 1.25, power: 1.6, epsilon: 0.12, surplusSlope: 0.05, acuteThreshold: 0.55 },
    { id: "P5_REPRODUCTION", weight: 1.35, power: 1.3, epsilon: 0.18, surplusSlope: 0.35, acuteThreshold: 0.45 },
  ],
  couplings: [
    // Acute drought suppresses reproduction & slows canopy expansion
    { from: "P2_HYDRATION", to: "P5_REPRODUCTION", strength: -0.38 },
    { from: "P2_HYDRATION", to: "P1_LIGHT", strength: -0.25 },
    // Mineral scarcity suppresses reproduction
    { from: "P3_MINERAL", to: "P5_REPRODUCTION", strength: -0.32 },
    // Herbivory damage diverts energy away from seeds and light expansion
    { from: "P4_DEFENSE", to: "P5_REPRODUCTION", strength: -0.45 },
    { from: "P4_DEFENSE", to: "P1_LIGHT", strength: -0.2 },
    // Severe shading suppresses reproduction
    { from: "P1_LIGHT", to: "P5_REPRODUCTION", strength: -0.25 },
  ],
};

export interface PlantAllocationRecord {
  readonly roots: number;
  readonly leaves: number;
  readonly stem: number;
  readonly defense: number;
  readonly seeds: number;
}

export interface PlantEntity {
  readonly id: number;
  readonly cellIdx: number;
  alive: boolean;
  /** Internal labile pools. */
  carbPool: number;
  waterPool: number;
  nPool: number;
  pPool: number;
  /** Structural & reproductive tissue pools (in stoichiometric mass units). */
  leavesCarb: number;
  leavesProt: number;
  rootsCarb: number;
  rootsProt: number;
  stemCarb: number;
  defenseCarb: number;
  defenseProt: number;
  seedLipid: number;
  seedProt: number;
  /** Herbivory damage cue in [0, 1] (decays over time). */
  damageCue: number;
  /** NEW, optional (not part of the drive-web-w1 port): which real,
   * already-simulated functional-web producer guild (see
   * `functionalWeb.ts`'s `dominantProducerGuild`) this plant was placed
   * to represent, if its spawn site was chosen that way. `undefined`
   * for plants spawned before that real biomass data existed to consult
   * (e.g. the very first microbial-mat seeding tick) -- never a
   * fabricated guess. */
  readonly originGuild?: GuildId;
  /** Diagnostics from most recent tick. */
  lastLight: number;
  lastStomatalOpen: number;
  lastPhotosynthesis: number;
  lastDrives: DriveWebResult<PlantDriveId>;
  /** Cumulative allocation invested into each organ across the plant's life. */
  cumulativeAllocation: {
    roots: number;
    leaves: number;
    stem: number;
    defense: number;
    seeds: number;
  };
}

export interface PlantWorldConfig {
  readonly substrate?: Partial<SubstrateConfig>;
  readonly driveWeb?: DriveWebConfig<PlantDriveId>;
  /** Initial plants placed per cell (default 1). */
  readonly initialPlantsPerCell?: number;
  /** Leaf area index per unit leaf mass (default 2.2). */
  readonly laiPerLeafMass?: number;
  /** Beer-Lambert canopy extinction coefficient (default 0.55). */
  readonly canopyExtinctionK?: number;
  /** Max photosynthesis rate per unit leaf mass per tick (default 0.35). */
  readonly vMaxPhoto?: number;
  /** Maintenance respiration rate per unit living biomass per tick (default 0.008). */
  readonly maintenanceRespRate?: number;
  /** Structural tissue turnover / litterfall rate per tick (default 0.004). */
  readonly litterRate?: number;
  /** Enable deterministic seed dispersal & germination when seed thresholds are met (default true). */
  readonly allowGermination?: boolean;
  /** Max plants allowed per cell to keep simulation bounded (default 6). */
  readonly maxPlantsPerCell?: number;
}

export interface PlantWorldState {
  readonly substrate: SubstrateState;
  readonly driveWeb: DriveWebConfig<PlantDriveId>;
  readonly plants: PlantEntity[];
  nextPlantId: number;
  readonly laiPerLeafMass: number;
  readonly canopyExtinctionK: number;
  readonly vMaxPhoto: number;
  readonly maintenanceRespRate: number;
  readonly litterRate: number;
  readonly allowGermination: boolean;
  readonly maxPlantsPerCell: number;
}

export function plantTotalBiomass(p: PlantEntity): number {
  return (
    p.carbPool +
    p.leavesCarb +
    p.leavesProt +
    p.rootsCarb +
    p.rootsProt +
    p.stemCarb +
    p.defenseCarb +
    p.defenseProt +
    p.seedProt +
    p.seedLipid * 2.0
  );
}

export function plantHeight(p: PlantEntity): number {
  return p.stemCarb / (0.3 + p.leavesCarb + p.leavesProt);
}

export function computePlantTotals(plants: readonly PlantEntity[]): ElementalTotals {
  let c = 0;
  let n = 0;
  let pTot = 0;
  let h2o = 0;
  let oRedox = 0;
  let energy = 0;

  for (const pl of plants) {
    if (!pl.alive) continue;
    const carbUnits = pl.carbPool + pl.leavesCarb + pl.rootsCarb + pl.stemCarb + pl.defenseCarb;
    const protUnits = pl.leavesProt + pl.rootsProt + pl.defenseProt + pl.seedProt;
    const lipidUnits = pl.seedLipid;

    const orgC =
      carbUnits * STOICHIOMETRY.C_PER_CARB +
      protUnits * STOICHIOMETRY.C_PER_PROT +
      lipidUnits * STOICHIOMETRY.C_PER_LIPID;
    const orgH2o =
      carbUnits * STOICHIOMETRY.H2O_PER_CARB +
      protUnits * STOICHIOMETRY.H2O_PER_PROT +
      lipidUnits * STOICHIOMETRY.H2O_PER_LIPID;
    const orgO2 =
      carbUnits * STOICHIOMETRY.O2_PER_CARB +
      protUnits * STOICHIOMETRY.O2_PER_PROT +
      lipidUnits * STOICHIOMETRY.O2_PER_LIPID;
    const orgE =
      carbUnits * STOICHIOMETRY.E_PER_CARB +
      protUnits * STOICHIOMETRY.E_PER_PROT +
      lipidUnits * STOICHIOMETRY.E_PER_LIPID;

    c += orgC;
    n += pl.nPool + protUnits * STOICHIOMETRY.N_PER_PROT;
    pTot += pl.pPool + protUnits * STOICHIOMETRY.P_PER_PROT;
    h2o += pl.waterPool + orgH2o;
    oRedox -= orgO2;
    energy += orgE;
  }

  return {
    totalC: c,
    totalN: n,
    totalP: pTot,
    totalH2o: h2o,
    totalORedox: oRedox,
    storedChemicalEnergy: energy,
  };
}

function makePlant(
  id: number,
  cellIdx: number,
  scale: number,
  driveWeb: DriveWebConfig<PlantDriveId>,
  originGuild?: GuildId,
): PlantEntity {
  const initialMargins: Record<PlantDriveId, number> = {
    P1_LIGHT: 0.7,
    P2_HYDRATION: 0.8,
    P3_MINERAL: 0.7,
    P4_DEFENSE: 1.0,
    P5_REPRODUCTION: 0.8,
  };
  return {
    id,
    cellIdx,
    alive: true,
    ...(originGuild !== undefined ? { originGuild } : {}),
    carbPool: 0.35 * scale,
    waterPool: 0.9 * scale,
    nPool: 0.12 * scale,
    pPool: 0.03 * scale,
    leavesCarb: 0.45 * scale,
    leavesProt: 0.18 * scale,
    rootsCarb: 0.35 * scale,
    rootsProt: 0.14 * scale,
    stemCarb: 0.2 * scale,
    defenseCarb: 0.04 * scale,
    defenseProt: 0.02 * scale,
    seedLipid: 0,
    seedProt: 0,
    damageCue: 0,
    lastLight: 0,
    lastStomatalOpen: 1,
    lastPhotosynthesis: 0,
    lastDrives: evaluateDriveWeb(driveWeb, initialMargins),
    cumulativeAllocation: { roots: 0, leaves: 0, stem: 0, defense: 0, seeds: 0 },
  };
}

/** Spawns a new living plant entity in `cellIdx` (used by Epoch 2 primary succession).
 * `originGuild`, if given, records which real functional-web producer guild
 * (see `dominantProducerGuild` in `functionalWeb.ts`) this plant represents --
 * purely a provenance tag, no effect on this plant's own physiology. */
export function spawnPlantInCell(
  world: PlantWorldState,
  cellIdx: number,
  scale = 0.65,
  originGuild?: GuildId,
): PlantEntity {
  const plant = makePlant(world.nextPlantId++, cellIdx, scale, world.driveWeb, originGuild);
  world.plants.push(plant);
  return plant;
}

export function createPlantWorld(config: PlantWorldConfig = {}): PlantWorldState {
  const substrate = createSubstrate(config.substrate);
  const driveWeb = config.driveWeb ?? DEFAULT_PLANT_DRIVE_WEB;
  const perCell = Math.max(0, config.initialPlantsPerCell ?? 1);
  const rng = createRng(substrate.config.seed).child("drive-web-plants");
  const plants: PlantEntity[] = [];
  let nextPlantId = 1;

  for (let cellIdx = 0; cellIdx < substrate.size; cellIdx++) {
    for (let k = 0; k < perCell; k++) {
      const scale = 0.85 + rng.next() * 0.3;
      plants.push(makePlant(nextPlantId++, cellIdx, scale, driveWeb));
    }
  }

  // Re-anchor conservation ledger to include initial plants + substrate together.
  const combinedInit = computeSubstrateTotals(substrate, computePlantTotals(plants));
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
    substrate,
    driveWeb,
    plants,
    nextPlantId,
    laiPerLeafMass: config.laiPerLeafMass ?? 2.2,
    canopyExtinctionK: config.canopyExtinctionK ?? 0.55,
    vMaxPhoto: config.vMaxPhoto ?? 0.35,
    maintenanceRespRate: config.maintenanceRespRate ?? 0.008,
    litterRate: config.litterRate ?? 0.004,
    allowGermination: config.allowGermination ?? true,
    maxPlantsPerCell: config.maxPlantsPerCell ?? 6,
  };
}

/**
 * Applies a deterministic herbivory damage event to a plant, moving removed
 * leaf tissue strictly into local substrate DOM (zero mass lost) and raising
 * the plant's `damageCue` to stimulate P4_DEFENSE.
 */
export function applyHerbivoryDamage(world: PlantWorldState, plantId: number, fraction = 0.25): void {
  const pl = world.plants.find((p) => p.id === plantId && p.alive);
  if (!pl) return;
  const f = clamp01(fraction);
  const cutCarb = pl.leavesCarb * f;
  const cutProt = pl.leavesProt * f;
  pl.leavesCarb -= cutCarb;
  pl.leavesProt -= cutProt;
  world.substrate.domCarb[pl.cellIdx] = world.substrate.domCarb[pl.cellIdx]! + cutCarb;
  world.substrate.domProt[pl.cellIdx] = world.substrate.domProt[pl.cellIdx]! + cutProt;
  pl.damageCue = clamp01(pl.damageCue + Math.min(0.85, f * 2.5));
}

function killPlantToSubstrate(pl: PlantEntity, sub: SubstrateState): void {
  const c = pl.cellIdx;
  const carbReturn = pl.carbPool + pl.leavesCarb + pl.rootsCarb + pl.stemCarb + pl.defenseCarb;
  const protReturn = pl.leavesProt + pl.rootsProt + pl.defenseProt + pl.seedProt;
  const lipidReturn = pl.seedLipid;

  sub.domCarb[c] = sub.domCarb[c]! + carbReturn;
  sub.domProt[c] = sub.domProt[c]! + protReturn;
  sub.domLipid[c] = sub.domLipid[c]! + lipidReturn;
  sub.h2oSoil[c] = sub.h2oSoil[c]! + pl.waterPool;
  sub.n[c] = sub.n[c]! + pl.nPool;
  sub.p[c] = sub.p[c]! + pl.pPool;

  pl.carbPool = 0;
  pl.waterPool = 0;
  pl.nPool = 0;
  pl.pPool = 0;
  pl.leavesCarb = 0;
  pl.leavesProt = 0;
  pl.rootsCarb = 0;
  pl.rootsProt = 0;
  pl.stemCarb = 0;
  pl.defenseCarb = 0;
  pl.defenseProt = 0;
  pl.seedLipid = 0;
  pl.seedProt = 0;
  pl.alive = false;
}

/**
 * Helper to respire `amount` of plant `carbPool` with local `O2` into
 * `CO2 + H2O_soil + Heat`. Returns actual amount respired.
 */
function respirePlantCarb(pl: PlantEntity, sub: SubstrateState, requested: number): number {
  const c = pl.cellIdx;
  const actual = Math.max(0, Math.min(requested, pl.carbPool, sub.o2[c]! / STOICHIOMETRY.O2_PER_CARB));
  if (actual <= 0) return 0;
  pl.carbPool -= actual;
  sub.o2[c] = sub.o2[c]! - actual * STOICHIOMETRY.O2_PER_CARB;
  sub.co2[c] = sub.co2[c]! + actual * STOICHIOMETRY.C_PER_CARB;
  sub.h2oSoil[c] = sub.h2oSoil[c]! + actual * STOICHIOMETRY.H2O_PER_CARB;
  sub.ledger.cumulativeHeatDissipated += actual * STOICHIOMETRY.E_PER_CARB;
  return actual;
}

/**
 * Helper to synthesize up to `requestedProt` units of Protein from `carbPool`,
 * `nPool`, `pPool`, and local `O2` (paying `PROT_SYNTH_RESP_CARB` synthesis heat).
 */
function synthesizeProtein(pl: PlantEntity, sub: SubstrateState, requestedProt: number): number {
  if (requestedProt <= 0) return 0;
  const c = pl.cellIdx;
  const carbPerUnit = 1.0 + STOICHIOMETRY.PROT_SYNTH_RESP_CARB;
  const o2PerUnit = STOICHIOMETRY.PROT_SYNTH_RESP_CARB * STOICHIOMETRY.O2_PER_CARB;
  const maxByCarb = pl.carbPool / carbPerUnit;
  const maxByN = pl.nPool / STOICHIOMETRY.N_PER_PROT;
  const maxByP = pl.pPool / STOICHIOMETRY.P_PER_PROT;
  const maxByO2 = o2PerUnit > 0 ? sub.o2[c]! / o2PerUnit : Infinity;
  const actual = Math.max(0, Math.min(requestedProt, maxByCarb, maxByN, maxByP, maxByO2));
  if (actual <= 0) return 0;

  // 1.0 Carb + N + P becomes Prot (conserving 1 C, 1 H2O_fixed, 1 E)
  pl.carbPool -= actual;
  pl.nPool -= actual * STOICHIOMETRY.N_PER_PROT;
  pl.pPool -= actual * STOICHIOMETRY.P_PER_PROT;
  // Synthesis respiration overhead -> CO2 + H2O + Heat
  const respCarb = actual * STOICHIOMETRY.PROT_SYNTH_RESP_CARB;
  pl.carbPool -= respCarb;
  sub.o2[c] = sub.o2[c]! - respCarb * STOICHIOMETRY.O2_PER_CARB;
  sub.co2[c] = sub.co2[c]! + respCarb * STOICHIOMETRY.C_PER_CARB;
  sub.h2oSoil[c] = sub.h2oSoil[c]! + respCarb * STOICHIOMETRY.H2O_PER_CARB;
  sub.ledger.cumulativeHeatDissipated += respCarb * STOICHIOMETRY.E_PER_CARB;
  return actual;
}

/**
 * Helper to synthesize up to `requestedLipid` units of Lipid from `carbPool`
 * (costing 2.2 Carb -> 1 Lipid [2.0 C/H2O/E] + 0.2 CO2 + 0.2 H2O + 0.2 Heat).
 */
function synthesizeLipid(pl: PlantEntity, sub: SubstrateState, requestedLipid: number): number {
  if (requestedLipid <= 0) return 0;
  const c = pl.cellIdx;
  const maxByCarb = pl.carbPool / STOICHIOMETRY.LIPID_CARB_COST;
  const maxByO2 = sub.o2[c]! / (STOICHIOMETRY.LIPID_SYNTH_RESP_CARB * STOICHIOMETRY.O2_PER_CARB);
  const actual = Math.max(0, Math.min(requestedLipid, maxByCarb, maxByO2));
  if (actual <= 0) return 0;

  pl.carbPool -= actual * STOICHIOMETRY.LIPID_CARB_COST;
  const resp = actual * STOICHIOMETRY.LIPID_SYNTH_RESP_CARB;
  sub.o2[c] = sub.o2[c]! - resp * STOICHIOMETRY.O2_PER_CARB;
  sub.co2[c] = sub.co2[c]! + resp * STOICHIOMETRY.C_PER_CARB;
  sub.h2oSoil[c] = sub.h2oSoil[c]! + resp * STOICHIOMETRY.H2O_PER_CARB;
  sub.ledger.cumulativeHeatDissipated += resp * STOICHIOMETRY.E_PER_CARB;
  return actual;
}

/** Fallback conversion from legacy 240-tick orbit to real 365-day year [T]. */
const LEGACY_DAYS_PER_TICK = 365 / 240;

/**
 * Advances the entire Plant + Substrate world by `dtDays` (supports fractional steps such as 0.5 / 0.25 d).
 * Legacy per-tick rates are converted to per-day via `1 / 1.5208` [T] and integrated with `1 - exp(-r*dt)`
 * for proportional pools or `r*dt` for flux rates.
 */
export function stepPlantWorld(world: PlantWorldState, dtDays = 1): void {
  if (dtDays <= 0) return;
  const steps = Math.max(1, Math.ceil(dtDays));
  const subDt = dtDays / steps;
  for (let s = 0; s < steps; s++) {
    stepPlantWorldSubStep(world, subDt);
  }
}

function stepPlantWorldSubStep(world: PlantWorldState, dt: number): void {
  const sub = world.substrate;
  const k = 1 / LEGACY_DAYS_PER_TICK; // [T] per-day fallback conversion factor
  const expFrac = (rPerDay: number): number => 1 - Math.exp(-Math.max(0, rPerDay) * dt);

  // Group living plants by cell (canonical sorted ID order for strict determinism).
  const byCell: PlantEntity[][] = Array.from({ length: sub.size }, () => []);
  for (const pl of world.plants) {
    if (pl.alive) {
      byCell[pl.cellIdx]!.push(pl);
    }
  }

  const newSeedlings: PlantEntity[] = [];

  for (let cellIdx = 0; cellIdx < sub.size; cellIdx++) {
    const occupants = byCell[cellIdx]!;
    if (occupants.length === 0) continue;

    const sky = sub.skyLight[cellIdx]!;
    const temp = sub.temperatureC[cellIdx]!;
    const tFac = thermalFactor(temp);

    // Precompute heights & leaf areas for Beer-Lambert canopy shading inside cell.
    const heights = occupants.map(plantHeight);
    const lais = occupants.map((pl) => world.laiPerLeafMass * (pl.leavesCarb + pl.leavesProt));

    for (let idx = 0; idx < occupants.length; idx++) {
      const pl = occupants[idx]!;
      const myHeight = heights[idx]!;
      let overheadLai = 0.35 * lais[idx]!; // mild self-shading
      for (let other = 0; other < occupants.length; other++) {
        if (other === idx) continue;
        const dh = heights[other]! - myHeight;
        // Smooth stratification: taller neighbors shade fully, equal height half, shorter lightly.
        const shadeWeight = 1 / (1 + Math.exp(-3.0 * dh));
        overheadLai += shadeWeight * lais[other]!;
      }

      const effLight = canopyLight(sky, overheadLai, world.canopyExtinctionK);
      pl.lastLight = effLight;

      // 0. Root-reserve resprouting after heavy defoliation (Bond & Midgley 2001 [V]):
      // strictly conserved internal transfer from below-ground reserves back to canopy.
      if (pl.leavesCarb < 0.02 && pl.rootsCarb >= 0.06 && pl.rootsProt >= 0.02 && tFac > 0.25 && effLight > 0.1) {
        const spFrac = expFrac(0.15 * k);
        const spC = pl.rootsCarb * spFrac;
        const spP = pl.rootsProt * spFrac;
        pl.rootsCarb -= spC;
        pl.rootsProt -= spP;
        pl.leavesCarb += spC;
        pl.leavesProt += spP;
      }

      const rootMass = pl.rootsCarb + pl.rootsProt;
      const leafMass = pl.leavesCarb + pl.leavesProt;
      const bio = Math.max(0.05, plantTotalBiomass(pl));

      // 1. Root uptake of H2O, N, P from local soil (conserved).
      const targetWater = 0.85 * bio;
      const targetN = 0.16 * bio;
      const targetP = 0.03 * bio;
      const rootCap = 0.25 * k * rootMass * dt;

      const waterDeficit = Math.max(0, targetWater * 1.2 - pl.waterPool);
      const waterTake = Math.min(waterDeficit, rootCap * 1.6, sub.h2oSoil[cellIdx]! * expFrac(0.25 * k));
      sub.h2oSoil[cellIdx] = sub.h2oSoil[cellIdx]! - waterTake;
      pl.waterPool += waterTake;

      const nDeficit = Math.max(0, targetN * 1.3 - pl.nPool);
      const nTake = Math.min(nDeficit, rootCap * 0.28, sub.n[cellIdx]! * expFrac(0.2 * k));
      sub.n[cellIdx] = sub.n[cellIdx]! - nTake;
      pl.nPool += nTake;

      const pDeficit = Math.max(0, targetP * 1.3 - pl.pPool);
      const pTake = Math.min(pDeficit, rootCap * 0.08, sub.p[cellIdx]! * expFrac(0.2 * k));
      sub.p[cellIdx] = sub.p[cellIdx]! - pTake;
      pl.pPool += pTake;

      // 2. Evaluate the 5 coupled plant drives.
      const lightRatio = sky > 0.05 ? effLight / sky : 0.5;
      const targetCarb = 0.45 * bio;
      const mLight = clamp01(0.68 * lightRatio + 0.32 * clamp01(pl.carbPool / Math.max(0.05, targetCarb)));
      const mHydration = clamp01(pl.waterPool / Math.max(0.05, targetWater));
      const mMineral = clamp01(
        Math.min(pl.nPool / Math.max(0.01, targetN), pl.pPool / Math.max(0.005, targetP)),
      );
      const mDefense = clamp01(1 - pl.damageCue);

      // Reproduction margin drops (urgency rises) ONLY when reserves & season are favorable.
      const carbSurplus = clamp01(pl.carbPool / Math.max(0.04, 0.22 * bio));
      const reserveSurplus = clamp01(Math.min(carbSurplus, mHydration, mMineral));
      const seasonFavorable = clamp01(tFac * (0.55 + 0.45 * clamp01(sky)));
      const mRepro = clamp01(1 - 0.9 * reserveSurplus * seasonFavorable);

      const drives = evaluateDriveWeb(world.driveWeb, {
        P1_LIGHT: mLight,
        P2_HYDRATION: mHydration,
        P3_MINERAL: mMineral,
        P4_DEFENSE: mDefense,
        P5_REPRODUCTION: mRepro,
      });
      pl.lastDrives = drives;

      // 3. Stomatal conductance closes under acute hydration deficit (conserves water, limits CO2).
      const stomatalOpen = clamp01((mHydration - 0.12) / 0.55);
      pl.lastStomatalOpen = stomatalOpen;

      // Conserved stomatal transpiration (plant water -> atmospheric vapor).
      const transp = Math.min(pl.waterPool * 0.4, 0.04 * k * leafMass * stomatalOpen * (0.3 + effLight) * dt);
      pl.waterPool -= transp;
      sub.h2oVapor[cellIdx] = sub.h2oVapor[cellIdx]! + transp;

      // 4. Liebig co-limited photosynthesis: 1 CO2 + 1 H2O + E_solar -> 1 Carb + 1 O2
      const enzymeFactor = pl.leavesProt / (0.08 + pl.leavesProt);
      const co2Lim = sub.co2[cellIdx]! / (1.5 + sub.co2[cellIdx]!);
      const lightLim = effLight / (0.35 + effLight);
      const waterLim = pl.waterPool / (0.25 + pl.waterPool);
      const liebig = Math.min(lightLim, waterLim, co2Lim, enzymeFactor);

      const wantFix = world.vMaxPhoto * k * leafMass * stomatalOpen * tFac * liebig * dt;
      const fixed = Math.max(
        0,
        Math.min(
          wantFix,
          sub.co2[cellIdx]! / STOICHIOMETRY.C_PER_CARB,
          pl.waterPool / STOICHIOMETRY.H2O_PER_CARB,
        ),
      );

      if (fixed > 0) {
        sub.co2[cellIdx] = sub.co2[cellIdx]! - fixed * STOICHIOMETRY.C_PER_CARB;
        pl.waterPool -= fixed * STOICHIOMETRY.H2O_PER_CARB;
        pl.carbPool += fixed;
        sub.o2[cellIdx] = sub.o2[cellIdx]! + fixed * STOICHIOMETRY.O2_PER_CARB;
        sub.ledger.cumulativeSolarFixed += fixed * STOICHIOMETRY.E_PER_CARB;
      }
      pl.lastPhotosynthesis = fixed;

      // 5. Maintenance respiration (paid from carbPool; shortfall causes tissue catabolism/death).
      const maintCost = world.maintenanceRespRate * k * bio * (0.4 + 0.6 * tFac) * dt;
      const paid = respirePlantCarb(pl, sub, maintCost);
      if (paid < maintCost * 0.5 && pl.carbPool < 1e-4) {
        // Severe starvation: return remaining tissue to DOM (lysis/death).
        killPlantToSubstrate(pl, sub);
        continue;
      }

      // 6. Continuous drive-weighted allocation of surplus carbPool across organs.
      const spendBudget = Math.max(0, pl.carbPool - 0.08 * bio) * expFrac(0.45 * k);
      if (spendBudget > 1e-6) {
        const sLight = drives.shares.P1_LIGHT;
        const sRoot = drives.shares.P2_HYDRATION + drives.shares.P3_MINERAL;
        const sDef = drives.shares.P4_DEFENSE;
        const sSeed = drives.shares.P5_REPRODUCTION;

        // Under shading (low lightRatio), P1_LIGHT channels more into stem height vs. flat leaves.
        const shadeFraction = clamp01(1 - lightRatio);
        const stemWeight = sLight * (0.25 + 0.6 * shadeFraction);
        const leafWeight = sLight * (0.75 - 0.6 * shadeFraction);

        // Allocate roots (Carb + Prot)
        const rootBudget = spendBudget * sRoot;
        const rootProt = synthesizeProtein(pl, sub, rootBudget * 0.35);
        const rootCarb = Math.min(pl.carbPool, rootBudget * 0.65);
        pl.carbPool -= rootCarb;
        pl.rootsCarb += rootCarb;
        pl.rootsProt += rootProt;
        pl.cumulativeAllocation.roots += rootCarb + rootProt;

        // Allocate stem height (Carb wood/stalk)
        const stemBudget = Math.min(pl.carbPool, spendBudget * stemWeight);
        pl.carbPool -= stemBudget;
        pl.stemCarb += stemBudget;
        pl.cumulativeAllocation.stem += stemBudget;

        // Allocate leaves (Carb + photosynthetic Prot)
        const leafBudget = spendBudget * leafWeight;
        const leafProt = synthesizeProtein(pl, sub, leafBudget * 0.38);
        const leafCarb = Math.min(pl.carbPool, leafBudget * 0.62);
        pl.carbPool -= leafCarb;
        pl.leavesCarb += leafCarb;
        pl.leavesProt += leafProt;
        pl.cumulativeAllocation.leaves += leafCarb + leafProt;

        // Allocate defense (structural Carb thorns + N-rich Prot alkaloids)
        const defBudget = spendBudget * sDef;
        const defProt = synthesizeProtein(pl, sub, defBudget * 0.45);
        const defCarb = Math.min(pl.carbPool, defBudget * 0.55);
        pl.carbPool -= defCarb;
        pl.defenseCarb += defCarb;
        pl.defenseProt += defProt;
        pl.cumulativeAllocation.defense += defCarb + defProt;

        // Allocate seeds (energy-dense Lipid + embryo Prot)
        const seedBudget = spendBudget * sSeed;
        const sProt = synthesizeProtein(pl, sub, seedBudget * 0.25);
        const sLipid = synthesizeLipid(pl, sub, (seedBudget * 0.75) / STOICHIOMETRY.LIPID_CARB_COST);
        pl.seedProt += sProt;
        pl.seedLipid += sLipid;
        pl.cumulativeAllocation.seeds += sProt + sLipid * STOICHIOMETRY.C_PER_LIPID;
      }

      // 7. Gentle tissue turnover / litterfall returning dead tissue strictly to DOM.
      const lr = expFrac(world.litterRate * k);
      const lc = pl.leavesCarb * lr;
      const lp = pl.leavesProt * lr;
      const rc = pl.rootsCarb * lr * 0.5;
      const rp = pl.rootsProt * lr * 0.5;
      const dc = pl.defenseCarb * lr * 0.5;
      const dp = pl.defenseProt * lr * 0.5;
      pl.leavesCarb -= lc;
      pl.leavesProt -= lp;
      pl.rootsCarb -= rc;
      pl.rootsProt -= rp;
      pl.defenseCarb -= dc;
      pl.defenseProt -= dp;
      sub.domCarb[cellIdx] = sub.domCarb[cellIdx]! + lc + rc + dc;
      sub.domProt[cellIdx] = sub.domProt[cellIdx]! + lp + rp + dp;

      // Herbivory damage cue decays smoothly over time.
      pl.damageCue = Math.max(0, pl.damageCue * Math.exp(Math.log(0.94) * k * dt) - 0.005 * k * dt);

      // 8. Deterministic seed germination when seed reserves cross threshold (strictly conserved).
      if (
        world.allowGermination &&
        pl.seedLipid >= 0.14 &&
        pl.seedProt >= 0.06 &&
        tFac >= 0.45 &&
        sub.h2oSoil[cellIdx]! > 1.0
      ) {
        // Pick deterministic target cell (same or cardinal neighbor based on plant id + tick).
        const { width, height } = sub.config;
        const x = cellIdx % width;
        const y = Math.floor(cellIdx / width);
        const dir = (pl.id + Math.floor(sub.tick)) % 5;
        let nx = x;
        let ny = y;
        if (dir === 1) nx = (x + 1) % width;
        else if (dir === 2) nx = (x - 1 + width) % width;
        else if (dir === 3) ny = (y + 1) % height;
        else if (dir === 4) ny = (y - 1 + height) % height;
        const targetCell = ny * width + nx;
        const targetCount =
          byCell[targetCell]!.length + newSeedlings.filter((s) => s.cellIdx === targetCell).length;

        if (targetCount < world.maxPlantsPerCell && isLandCell(sub, targetCell)) {
          const transferLipid = 0.12;
          const transferProt = 0.05;
          pl.seedLipid -= transferLipid;
          pl.seedProt -= transferProt;

          const child = makePlant(world.nextPlantId++, targetCell, 0, world.driveWeb);
          // Convert seed lipid/prot cleanly into starter tissues (exact elemental equivalence:
          // 1 Lipid = 2.0 Carb-units of C/H2O/E, so keep 0.02 lipid reserve + convert 0.10 lipid -> 0.20 carb units).
          child.seedLipid = 0.02;
          const carbEquiv = (transferLipid - 0.02) * STOICHIOMETRY.C_PER_LIPID;
          child.carbPool = carbEquiv * 0.35;
          child.leavesCarb = carbEquiv * 0.3;
          child.rootsCarb = carbEquiv * 0.25;
          child.stemCarb = carbEquiv * 0.1;
          child.leavesProt = transferProt * 0.55;
          child.rootsProt = transferProt * 0.45;
          newSeedlings.push(child);
        }
      }
    }
  }

  for (const child of newSeedlings) {
    world.plants.push(child);
  }

  // Advance abiotic hydrology, decomposition, and conservative diffusion.
  stepSubstrateAbiotic(sub, dt);
}

export function auditPlantWorldConservation(
  world: PlantWorldState,
  tolerance = 1e-9,
): ConservationAudit {
  return auditSubstrateConservation(world.substrate, computePlantTotals(world.plants), tolerance);
}
