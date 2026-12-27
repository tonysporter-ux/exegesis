/**
 * PROVENANCE: verbatim-logic port from the same source workspace as
 * `@ecology/*` and `src/npc/humanoid.ts` (see those files' headers) --
 * `construction.ts`, `exegesis-unified`, branch `drive-web-w1`, commit
 * `79f35e4` (`packages/world-engine/src/drive-web/construction.ts`).
 * Second module of the world-engine layer of the `drive-web-w1` chain
 * (per `docs/design/drive-web-world-integration-plan.md`, option C);
 * depends only on `@ecology/index` and `src/npc/humanoid.ts`'s
 * `HumanoidNpc` (both already ported), confirmed via
 * `grep -n "^import" construction.ts humanoid.ts genesis.ts` before this
 * increment started.
 *
 * Placed in `src/world/` (not `src/npc/`) alongside `sites.ts`: this
 * module manages per-cell `StructureSite`s, the same conceptual layer
 * as `sites.ts`'s `SiteGraph`, not per-NPC physiology.
 *
 * Two import-path fixes, same pattern as every prior module in this
 * chain:
 *   - `@ecology/drive-web/index` -> `@ecology/index` (this project's
 *     ecology barrel, confirmed to export `STOICHIOMETRY`,
 *     `ElementalTotals`, `GeologyState`, `SubstrateState`).
 *   - `@ecology/drive-web/animals` -> `@ecology/index` (this project's
 *     ecology barrel also re-exports `AnimalWorldState` via
 *     `export * from "./animals"`; no separate `@ecology/animals`
 *     alias target was introduced, so both type imports are folded into
 *     one `@ecology/index` import).
 * No logic change.
 *
 * Original header follows, unchanged:
 *
 * Conserved Component-by-Component Modular Architecture Engine (Phase W5).
 *
 * Structures are NEVER popped into existence as pre-authored buildings. Every
 * structure on a tile is an explicit `StructureSite` assembled one physical
 * component at a time from local conserved materials harvested directly from
 * the world:
 *   - `wood`  : harvested from living plant `stemCarb` (conserves C, H2O, O2, E)
 *   - `fiber` : harvested from living plant `leavesCarb` (conserves C, H2O, O2, E)
 *   - `hide`  : harvested from fresh/available carcass `prot` + `lipid` (conserves C, N, P, H2O, O2, E)
 *   - `stone` : quarried from `geology.bedrock` (conserves rock mass)
 *   - `clay`  : dug from alluvial `geology.sediment` (conserves rock mass)
 *
 * Architectural form emerges strictly from individual needs + local physics:
 *   - Cold climates -> hearth + enclosed walls + steep snow-shedding roof pitch.
 *   - Hot arid climates -> posts + flat shade canopy, intentionally leaving walls
 *     open for cross-ventilation + stone well shaft driven by hydration need.
 *   - Predator pressure -> palisade stakes + elevated watch platform.
 *   - Big-game hunting surplus -> abundant hides -> hide walls/canopies + drying rack.
 *
 * Strictly deterministic (zero Math.random, zero probability rolls) and
 * mass/energy conserved (< 1e-9 drift across harvest, construction, and decay).
 */

import {
  STOICHIOMETRY,
  type AnimalWorldState,
  type ElementalTotals,
  type GeologyState,
  type SubstrateState,
} from "@ecology/index";
import type { HumanoidNpc } from "@npc/humanoid";

export type BuildingMaterial = "wood" | "fiber" | "stone" | "clay" | "hide";

export type ComponentKind =
  | "hearth"
  | "foundation"
  | "palisade"
  | "posts"
  | "wall_nw"
  | "wall_ne"
  | "wall_sw"
  | "wall_se"
  | "roof"
  | "platform"
  | "drying_rack"
  | "well";

export type RoofStyle = "none" | "flat_canopy" | "gable" | "steep_alpine" | "dome_tent";

export interface PlacedComponent {
  readonly kind: ComponentKind;
  readonly material: BuildingMaterial;
  readonly builtAtTick: number;
  readonly builderId: string;
  /** Conserved mass stored inside this physical component. */
  readonly rockMass: number;
  readonly carbMass: number;
  readonly protMass: number;
  readonly lipidMass: number;
  /** Structural integrity in [0, 1]; decays slowly when abandoned. */
  integrity: number;
}

export interface StructurePhysics {
  readonly thermalInsulation: number;
  readonly shadeCooling: number;
  readonly predatorBarrier: number;
  readonly storageBonus: number;
  /** Effective shelter quality [0..0.95] for an individual at ambient `tempC`. */
  readonly effectiveShelter: number;
  /** Human-readable emergent vernacular summary derived purely from installed parts. */
  readonly emergentFormLabel: string;
}

export interface StructureSite {
  readonly cellIdx: number;
  readonly components: PlacedComponent[];
  /** Roof pitch style chosen physically from climate & material when roof is placed. */
  roofStyle: RoofStyle;
  /** Peak component count ever reached (for archaeological ruin memory). */
  peakComponents: number;
  /** Last tick an NPC maintained or added to this site. */
  lastMaintainedTick: number;
}

export interface ConstructionTotals {
  readonly elemental: ElementalTotals;
  readonly rockMass: number;
}

export interface PlacementReceipt {
  readonly cellIdx: number;
  readonly kind: ComponentKind;
  readonly material: BuildingMaterial;
  readonly builderId: string;
  readonly roofStyle: RoofStyle;
  readonly totalComponents: number;
}

const MATERIAL_UNIT_MASS: Readonly<Record<BuildingMaterial, number>> = {
  wood: 0.08,
  fiber: 0.08,
  stone: 0.012,
  clay: 0.012,
  hide: 0.08,
};

/** Counts conserved rock + elemental pools locked inside all active structures. */
export function computeStructureTotals(sites: ReadonlyMap<number, StructureSite>): ConstructionTotals {
  let rockMass = 0;
  let totalC = 0;
  let totalN = 0;
  let totalP = 0;
  let totalH2o = 0;
  let totalORedox = 0;
  let storedChemicalEnergy = 0;

  for (const site of sites.values()) {
    for (const c of site.components) {
      rockMass += c.rockMass;
      const orgC =
        c.carbMass * STOICHIOMETRY.C_PER_CARB +
        c.protMass * STOICHIOMETRY.C_PER_PROT +
        c.lipidMass * STOICHIOMETRY.C_PER_LIPID;
      const orgH2o =
        c.carbMass * STOICHIOMETRY.H2O_PER_CARB +
        c.protMass * STOICHIOMETRY.H2O_PER_PROT +
        c.lipidMass * STOICHIOMETRY.H2O_PER_LIPID;
      const orgO2 =
        c.carbMass * STOICHIOMETRY.O2_PER_CARB +
        c.protMass * STOICHIOMETRY.O2_PER_PROT +
        c.lipidMass * STOICHIOMETRY.O2_PER_LIPID;
      const orgE =
        c.carbMass * STOICHIOMETRY.E_PER_CARB +
        c.protMass * STOICHIOMETRY.E_PER_PROT +
        c.lipidMass * STOICHIOMETRY.E_PER_LIPID;

      totalC += orgC;
      totalN += c.protMass * STOICHIOMETRY.N_PER_PROT;
      totalP += c.protMass * STOICHIOMETRY.P_PER_PROT;
      totalH2o += orgH2o;
      totalORedox -= orgO2;
      storedChemicalEnergy += orgE;
    }
  }

  return {
    rockMass,
    elemental: { totalC, totalN, totalP, totalH2o, totalORedox, storedChemicalEnergy },
  };
}

export function hasComponent(site: StructureSite, kind: ComponentKind): boolean {
  return site.components.some((c) => c.kind === kind);
}

export function getComponent(site: StructureSite, kind: ComponentKind): PlacedComponent | undefined {
  return site.components.find((c) => c.kind === kind);
}

export function wallCount(site: StructureSite): number {
  let n = 0;
  for (const c of site.components) {
    if (c.kind === "wall_nw" || c.kind === "wall_ne" || c.kind === "wall_sw" || c.kind === "wall_se") {
      n++;
    }
  }
  return n;
}

/**
 * Evaluates physical performance of an assembled `StructureSite` purely from its
 * installed components and their materials (insulation, ventilation shade,
 * predator barrier, and food storage).
 */
export function evaluateStructurePhysics(
  site: StructureSite | undefined,
  ambientTempC: number,
): StructurePhysics {
  if (!site || site.components.length === 0) {
    return {
      thermalInsulation: 0,
      shadeCooling: 0,
      predatorBarrier: 0,
      storageBonus: 0,
      effectiveShelter: 0,
      emergentFormLabel: "Open Ground",
    };
  }

  let thermal = 0;
  let shade = 0;
  let barrier = 0;
  let storage = 0;
  let walls = 0;
  let hasHearth = false;
  let hasRoof = false;
  let hasPalisade = false;
  let hasPlatform = false;
  let hasWell = false;
  let hasPosts = false;
  const matCounts: Record<BuildingMaterial, number> = { wood: 0, fiber: 0, stone: 0, clay: 0, hide: 0 };

  for (const comp of site.components) {
    const q = comp.integrity;
    matCounts[comp.material] += 1;
    switch (comp.kind) {
      case "hearth":
        hasHearth = true;
        thermal += 0.24 * q;
        barrier += 0.08 * q;
        break;
      case "foundation":
        thermal += (comp.material === "stone" || comp.material === "clay" ? 0.08 : 0.05) * q;
        storage += 0.1 * q;
        break;
      case "palisade":
        hasPalisade = true;
        barrier += (comp.material === "stone" ? 0.44 : 0.36) * q;
        break;
      case "posts":
        hasPosts = true;
        shade += 0.06 * q;
        break;
      case "wall_nw":
      case "wall_ne":
      case "wall_sw":
      case "wall_se": {
        walls++;
        const matTherm =
          comp.material === "hide" ? 0.115 : comp.material === "stone" ? 0.105 : comp.material === "wood" ? 0.1 : 0.095;
        const matBar = comp.material === "stone" ? 0.12 : comp.material === "wood" ? 0.095 : 0.075;
        thermal += matTherm * q;
        barrier += matBar * q;
        break;
      }
      case "roof": {
        hasRoof = true;
        const snowBonus = ambientTempC < 2 && site.roofStyle === "steep_alpine" ? 0.09 : 0;
        thermal += (0.22 + snowBonus) * q;
        shade += (site.roofStyle === "flat_canopy" ? 0.56 : 0.42) * q;
        storage += 0.25 * q;
        break;
      }
      case "platform":
        hasPlatform = true;
        barrier += 0.28 * q;
        break;
      case "drying_rack":
        storage += 0.28 * q;
        break;
      case "well":
        hasWell = true;
        shade += 0.05 * q;
        break;
    }
  }

  // Open-sided roofed pavilions get a real cross-ventilation cooling bonus in hot climates!
  if (hasRoof && walls <= 1) {
    shade += 0.26;
  } else if (hasRoof && walls >= 3) {
    // Enclosed walls trap heat (great in cold, slightly less breezy in heat)
    thermal += 0.08;
    shade = Math.max(0.15, shade - 0.12);
  }

  const thermalInsulation = Math.min(0.95, thermal);
  const shadeCooling = Math.min(0.92, shade);
  const predatorBarrier = Math.min(0.94, barrier);
  const storageBonus = Math.min(0.75, storage);

  // Effective shelter blends thermal insulation in cool/cold weather with shade cooling in hot weather
  const isHot = ambientTempC > 25;
  const effectiveShelter = Math.min(
    0.95,
    isHot
      ? shadeCooling * 0.78 + predatorBarrier * 0.22
      : thermalInsulation * 0.78 + predatorBarrier * 0.22,
  );

  // Derive descriptive form name strictly from dominant material + physical morphology
  const dominantMat = (Object.entries(matCounts) as [BuildingMaterial, number][])
    .sort((a, b) => b[1] - a[1])[0]![0];
  const matWord: Record<BuildingMaterial, string> = {
    wood: "Timber",
    fiber: "Reed-Thatch",
    stone: "Stone",
    clay: "Earthen",
    hide: "Hide-Pelt",
  };

  let form = "Camp Site";
  if (hasPlatform && walls >= 3) form = `${matWord[dominantMat]} Watch-Keep`;
  else if (hasRoof && walls >= 4) {
    form =
      site.roofStyle === "steep_alpine"
        ? `Alpine ${matWord[dominantMat]} Lodge`
        : site.roofStyle === "dome_tent"
          ? `${matWord[dominantMat]} Dome Hall`
          : `${matWord[dominantMat]} Enclosed Hall`;
  } else if (hasRoof && walls <= 1) form = `Open ${matWord[dominantMat]} Pavilion`;
  else if (hasRoof) form = `${matWord[dominantMat]} Lean-To Dwelling`;
  else if (hasPalisade && hasHearth) form = `${matWord[dominantMat]} Palisade Hearth`;
  else if (walls > 0 || hasPosts) form = `${matWord[dominantMat]} Frame (${walls}/4 walls)`;
  else if (hasWell) form = "Stone Wellhead";
  else if (hasHearth) form = "Open Hearth Ring";

  return {
    thermalInsulation,
    shadeCooling,
    predatorBarrier,
    storageBonus,
    effectiveShelter,
    emergentFormLabel: form,
  };
}

/** Measures physical availability of each of the 5 conserved materials on `cellIdx` and immediate neighbors. */
function measureLocalMaterialSupply(
  cellIdx: number,
  geo: GeologyState,
  animalWorld: AnimalWorldState,
): Record<BuildingMaterial, number> {
  const { width, height } = geo;
  const gx = cellIdx % width;
  const gy = Math.floor(cellIdx / width);
  const patch: number[] = [cellIdx];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const nx = gx + dx;
    const ny = gy + dy;
    if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
      patch.push(ny * width + nx);
    }
  }
  const patchSet = new Set(patch);

  let wood = 0;
  let fiber = 0;
  for (const pl of animalWorld.plantWorld.plants) {
    if (!pl.alive || !patchSet.has(pl.cellIdx)) continue;
    wood += Math.max(0, pl.stemCarb - 0.04);
    fiber += Math.max(0, pl.leavesCarb - 0.08);
  }

  let hide = 0;
  for (const c of animalWorld.carcasses) {
    if (!patchSet.has(c.cellIdx)) continue;
    hide += c.prot + c.lipid;
  }

  let stone = 0;
  let clay = 0;
  for (const ci of patch) {
    stone += Math.max(0, geo.bedrock[ci]! - 0.08) * 2.2;
    clay += Math.max(0, geo.sediment[ci]! - 0.005) * 10.0;
  }

  return { wood, fiber, stone, clay, hide };
}

/**
 * Conserved harvest of one unit of `material` from `cellIdx` (or immediate 4-neighbors).
 * Returns exact mass extracted so total rock + elemental pools stay < 1e-9 conserved.
 */
function harvestMaterialConserved(
  cellIdx: number,
  material: BuildingMaterial,
  geo: GeologyState,
  animalWorld: AnimalWorldState,
): { rockMass: number; carbMass: number; protMass: number; lipidMass: number } | null {
  const { width, height } = geo;
  const gx = cellIdx % width;
  const gy = Math.floor(cellIdx / width);
  const patch: number[] = [cellIdx];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const nx = gx + dx;
    const ny = gy + dy;
    if (nx >= 0 && nx < width && ny >= 0 && ny < height) patch.push(ny * width + nx);
  }
  const patchSet = new Set(patch);
  const need = MATERIAL_UNIT_MASS[material];

  if (material === "wood") {
    let taken = 0;
    for (const pl of animalWorld.plantWorld.plants) {
      if (!pl.alive || !patchSet.has(pl.cellIdx)) continue;
      const avail = Math.max(0, pl.stemCarb - 0.03);
      if (avail <= 1e-6) continue;
      const take = Math.min(avail, need - taken);
      pl.stemCarb -= take;
      taken += take;
      if (taken >= need - 1e-6) break;
    }
    return taken > 0.01 ? { rockMass: 0, carbMass: taken, protMass: 0, lipidMass: 0 } : null;
  }

  if (material === "fiber") {
    let taken = 0;
    for (const pl of animalWorld.plantWorld.plants) {
      if (!pl.alive || !patchSet.has(pl.cellIdx)) continue;
      const avail = Math.max(0, pl.leavesCarb - 0.05);
      if (avail <= 1e-6) continue;
      const take = Math.min(avail, need - taken);
      pl.leavesCarb -= take;
      taken += take;
      if (taken >= need - 1e-6) break;
    }
    return taken > 0.01 ? { rockMass: 0, carbMass: taken, protMass: 0, lipidMass: 0 } : null;
  }

  if (material === "hide") {
    let protTaken = 0;
    let lipidTaken = 0;
    for (const c of animalWorld.carcasses) {
      if (!patchSet.has(c.cellIdx)) continue;
      const availP = c.prot;
      const availL = c.lipid;
      if (availP + availL <= 1e-5) continue;
      const rem = need - (protTaken + lipidTaken);
      const frac = Math.min(1, rem / (availP + availL));
      const tp = availP * frac;
      const tl = availL * frac;
      c.prot -= tp;
      c.lipid -= tl;
      protTaken += tp;
      lipidTaken += tl;
      if (protTaken + lipidTaken >= need - 1e-6) break;
    }
    return protTaken + lipidTaken > 0.01
      ? { rockMass: 0, carbMass: 0, protMass: protTaken, lipidMass: lipidTaken }
      : null;
  }

  if (material === "clay") {
    let taken = 0;
    for (const ci of patch) {
      const avail = Math.max(0, geo.sediment[ci]! - 0.002);
      if (avail <= 1e-6) continue;
      const take = Math.min(avail, need - taken);
      geo.sediment[ci] = geo.sediment[ci]! - take;
      geo.elevation[ci] = geo.bedrock[ci]! + geo.sediment[ci]!;
      taken += take;
      if (taken >= need - 1e-6) break;
    }
    return taken > 0.002 ? { rockMass: taken, carbMass: 0, protMass: 0, lipidMass: 0 } : null;
  }

  // stone from bedrock (always available on terrestrial crust)
  let taken = 0;
  for (const ci of patch) {
    const avail = Math.max(0, geo.bedrock[ci]! - 0.05);
    if (avail <= 1e-6) continue;
    const take = Math.min(avail, need - taken);
    geo.bedrock[ci] = geo.bedrock[ci]! - take;
    geo.elevation[ci] = geo.bedrock[ci]! + geo.sediment[ci]!;
    taken += take;
    if (taken >= need - 1e-6) break;
  }
  return taken > 0.002 ? { rockMass: taken, carbMass: 0, protMass: 0, lipidMass: 0 } : null;
}

/**
 * Picks the best available local material for `kind` given local resource supply
 * and the builder's hunting/material experience (no hardcoded style presets!).
 */
function pickLocalMaterial(
  kind: ComponentKind,
  supply: Record<BuildingMaterial, number>,
  npc: HumanoidNpc,
  ambientTempC: number,
): BuildingMaterial {
  // Allowed materials & physical suitability weights per component role
  const weights: Partial<Record<BuildingMaterial, number>> =
    kind === "hearth"
      ? { stone: 1.5, clay: 1.3 }
      : kind === "well"
        ? { stone: 1.7, clay: 1.2 }
        : kind === "foundation"
          ? { stone: 1.4, clay: 1.3, wood: 1.0 }
          : kind === "posts" || kind === "platform" || kind === "drying_rack"
            ? { wood: 1.7, stone: 1.1 }
            : kind === "palisade"
              ? { wood: 1.6, stone: 1.35 }
              : kind === "roof"
                ? {
                    hide: (npc.largeKillsCount > 0 || ambientTempC < 4 ? 1.85 : 1.0),
                    fiber: 1.45,
                    wood: 1.35,
                    clay: ambientTempC > 18 ? 1.5 : 0.85,
                    stone: 0.9,
                  }
                : {
                    // walls
                    hide: (npc.largeKillsCount > 0 || ambientTempC < 4 ? 1.65 : 0.95),
                    wood: 1.4,
                    clay: 1.35,
                    stone: 1.3,
                    fiber: 1.05,
                  };

  let bestMat: BuildingMaterial = "stone";
  let bestScore = -1;
  for (const [mat, w] of Object.entries(weights) as [BuildingMaterial, number][]) {
    const avail = supply[mat];
    if (avail < MATERIAL_UNIT_MASS[mat] * 0.5) continue;
    const score = w * Math.min(2.2, avail / Math.max(0.01, MATERIAL_UNIT_MASS[mat] * 2.5));
    if (score > bestScore) {
      bestScore = score;
      bestMat = mat;
    }
  }
  return bestMat;
}

/**
 * Selects the next single physical component an NPC should add to `site` based
 * strictly on current environmental pressures and individual drives:
 *   - Cold weather -> hearth -> foundation -> posts -> walls (all 4) -> steep roof
 *   - Hot arid climate -> foundation -> posts -> flat shade canopy -> well (skips enclosing walls!)
 *   - Predator pressure -> palisade early, watch platform once framed
 *   - Preserved meat surplus -> drying rack
 */
export function selectNextComponent(
  site: StructureSite,
  ambientTempC: number,
  soilWater: number,
  nearbyPredators: number,
  hasPreservedOrCarcass: boolean,
): { kind: ComponentKind; roofStyle?: RoofStyle } | null {
  const isCold = ambientTempC < 10;
  const isHotDry = ambientTempC > 22 && soilWater < 8.0;
  const isFreezing = ambientTempC < 3;

  // 1. Immediate survival need: hearth in cool/cold weather, or palisade if predators are close
  if (!hasComponent(site, "hearth") && ambientTempC < 24) {
    return { kind: "hearth" };
  }
  if (!hasComponent(site, "palisade") && nearbyPredators >= 1) {
    return { kind: "palisade" };
  }
  if (!hasComponent(site, "well") && soilWater < 7.0) {
    return { kind: "well" };
  }

  // 2. Structural skeleton: foundation plinth -> corner posts
  if (!hasComponent(site, "foundation")) {
    return { kind: "foundation" };
  }
  if (!hasComponent(site, "posts")) {
    return { kind: "posts" };
  }

  // 3. Hot/arid shade-first branching: roof canopy BEFORE walls, and keep walls open for breeze!
  if (isHotDry) {
    if (!hasComponent(site, "roof")) {
      return { kind: "roof", roofStyle: "flat_canopy" };
    }
    if (!hasComponent(site, "wall_nw")) {
      // Single windbreak wall only in hot dry regions
      return { kind: "wall_nw" };
    }
    if (hasPreservedOrCarcass && !hasComponent(site, "drying_rack")) {
      return { kind: "drying_rack" };
    }
    if (nearbyPredators >= 1 && !hasComponent(site, "platform")) {
      return { kind: "platform" };
    }
    return null;
  }

  // 4. Temperate/cold progressive enclosure: NW -> NE back walls -> roof -> SW -> SE front walls
  if (!hasComponent(site, "wall_nw")) return { kind: "wall_nw" };
  if (!hasComponent(site, "wall_ne")) return { kind: "wall_ne" };
  if (!hasComponent(site, "roof")) {
    const roofStyle: RoofStyle = isFreezing ? "steep_alpine" : "gable";
    return { kind: "roof", roofStyle };
  }
  if (!hasComponent(site, "wall_sw")) return { kind: "wall_sw" };
  if (!hasComponent(site, "wall_se") && (isCold || nearbyPredators >= 1 || ambientTempC < 18)) {
    return { kind: "wall_se" };
  }

  // 5. Specialized upgrades driven by predator defense, food storage, or dry conditions
  if (hasPreservedOrCarcass && !hasComponent(site, "drying_rack")) {
    return { kind: "drying_rack" };
  }
  if ((nearbyPredators >= 1 || site.components.length >= 7) && !hasComponent(site, "platform")) {
    return { kind: "platform" };
  }
  if (!hasComponent(site, "palisade") && site.components.length >= 8) {
    return { kind: "palisade" };
  }
  if (!hasComponent(site, "well") && soilWater < 8.5) {
    return { kind: "well" };
  }

  return null;
}

/**
 * Performs ONE conserved component build step for `npc` at `npc.cellIdx`.
 * Returns a `PlacementReceipt` if a new component was built (or null if site is complete
 * and was simply repaired/maintained).
 */
export function buildOneComponentAtCell(
  sites: Map<number, StructureSite>,
  npc: HumanoidNpc,
  geo: GeologyState,
  animalWorld: AnimalWorldState,
  nearbyPredators: number,
): PlacementReceipt | null {
  const sub = animalWorld.substrate;
  const ci = npc.cellIdx;
  const tick = sub.tick;
  const ambientTempC = sub.temperatureC[ci]! + animalWorld.temperatureOffsetC;
  const soilWater = sub.h2oSoil[ci]!;

  // Do not build terrestrial houses inside deep submerged lakes
  if (soilWater >= 13.5) return null;

  let site = sites.get(ci);
  if (!site) {
    site = {
      cellIdx: ci,
      components: [],
      roofStyle: "none",
      peakComponents: 0,
      lastMaintainedTick: tick,
    };
    sites.set(ci, site);
  }
  site.lastMaintainedTick = tick;

  // First repair any weathered component below 0.9 integrity
  for (const c of site.components) {
    if (c.integrity < 0.9) {
      c.integrity = Math.min(1.0, c.integrity + 0.25);
    }
  }

  const hasPreservedOrCarcass =
    npc.preservedCarb + npc.preservedProt + npc.preservedLipid > 0.02 ||
    animalWorld.carcasses.some((c) => c.cellIdx === ci && c.prot + c.lipid > 0.05);

  const plan = selectNextComponent(site, ambientTempC, soilWater, nearbyPredators, hasPreservedOrCarcass);
  if (!plan) return null;

  const supply = measureLocalMaterialSupply(ci, geo, animalWorld);
  let chosenMat = pickLocalMaterial(plan.kind, supply, npc, ambientTempC);
  let harvested = harvestMaterialConserved(ci, chosenMat, geo, animalWorld);

  // Fallback to bedrock stone if chosen organic material ran below threshold
  if (!harvested && chosenMat !== "stone") {
    chosenMat = "stone";
    harvested = harvestMaterialConserved(ci, "stone", geo, animalWorld);
  }
  if (!harvested) return null;

  // If roof uses hide, naturally forms a curved hide dome/tent canopy
  let roofStyle = site.roofStyle;
  if (plan.kind === "roof") {
    roofStyle = chosenMat === "hide" ? "dome_tent" : (plan.roofStyle ?? "gable");
    site.roofStyle = roofStyle;
  }

  site.components.push({
    kind: plan.kind,
    material: chosenMat,
    builtAtTick: tick,
    builderId: npc.id,
    rockMass: harvested.rockMass,
    carbMass: harvested.carbMass,
    protMass: harvested.protMass,
    lipidMass: harvested.lipidMass,
    integrity: 1.0,
  });
  if (site.components.length > site.peakComponents) {
    site.peakComponents = site.components.length;
  }

  return {
    cellIdx: ci,
    kind: plan.kind,
    material: chosenMat,
    builderId: npc.id,
    roofStyle: site.roofStyle,
    totalComponents: site.components.length,
  };
}

/**
 * Decays abandoned structures component-by-component, returning organic materials
 * strictly to `substrate.dom*` and mineral materials strictly to `geology.sediment`
 * (< 1e-9 conservation drift).
 */
export function decayAbandonedStructures(
  sites: Map<number, StructureSite>,
  geo: GeologyState,
  substrate: SubstrateState,
  currentTick: number,
  abandonGraceTicks = 28,
  decayRate = 0.015,
): number {
  let collapsedCount = 0;

  for (const [ci, site] of sites) {
    if (currentTick - site.lastMaintainedTick < abandonGraceTicks) continue;
    if (site.components.length === 0) continue;

    // Decay the topmost (most exposed) component first (roof/platform -> walls -> frame -> foundation)
    const top = site.components[site.components.length - 1]!;
    top.integrity -= decayRate;
    if (top.integrity <= 0) {
      site.components.pop();
      collapsedCount++;
      // Return exact conserved mass to geology sediment & substrate DOM!
      if (top.rockMass > 0) {
        geo.sediment[ci] = geo.sediment[ci]! + top.rockMass;
        geo.elevation[ci] = geo.bedrock[ci]! + geo.sediment[ci]!;
      }
      if (top.carbMass > 0) substrate.domCarb[ci] = substrate.domCarb[ci]! + top.carbMass;
      if (top.protMass > 0) substrate.domProt[ci] = substrate.domProt[ci]! + top.protMass;
      if (top.lipidMass > 0) substrate.domLipid[ci] = substrate.domLipid[ci]! + top.lipidMass;
      if (top.kind === "roof") site.roofStyle = "none";
    }
  }

  return collapsedCount;
}
