/**
 * PROVENANCE: verbatim-logic port from the same source workspace as
 * `@ecology/driveWeb.ts`/`@ecology/substrate.ts` (see those files'
 * headers) -- `geology.ts`, `exegesis-unified`, branch `drive-web-w1`,
 * commit `79f35e4`. Second module of the `drive-web-w1` world-genesis
 * chain being ported per `docs/design/drive-web-world-integration-plan.md`
 * (option C). Depends on `@ecology/substrate.ts` (ported in the same
 * increment as this file) and `@ias/reaction-diffusion`'s
 * `createGrayScottState`/`step`, both already present in and compatible
 * with this project (same Gray-Scott engine this project's own IAS
 * origin field uses, confirmed by reading `src/ias/reaction-diffusion.ts`:
 * `createGrayScottState(resolution, rng)` / `step(state, params, options
 * = {})` match this file's call sites exactly, no changes needed there).
 *
 * Original header follows, unchanged:
 *
 * Conserved Geologic Substrate: Tectonics, Orographic Hydrology, Erosion & Weathering (Phase W4).
 *
 * Bootstraps a barren mineral crust into emergent mountains, rift basins,
 * carved river networks, waterfalls, lakes, and fertile alluvial soils BEFORE plants,
 * wildlife, or humans inhabit the land.
 *
 * Conservation guarantees (all < 1e-9 drift):
 *   - Crustal volume: sum(bedrock + sediment) is strictly conserved across uplift, erosion,
 *     and alluvial deposition.
 *   - Water mass: sum(h2oSoil + h2oVapor) is strictly conserved across orographic rain,
 *     evaporation, vapor transport, and gravity-driven downhill river runoff.
 *   - Bioavailable + crustal N & P: weathering transfers crustMineralN -> substrate.n and
 *     crustMineralP -> substrate.p with exact 1:1 accounting; alluvial runoff transfers
 *     dissolved N/P pairwise with zero loss.
 *
 * Strictly deterministic: seeded RNG used only at t=0 to define initial plate centers,
 * velocities, and micro-relief; zero runtime probability rolls.
 */

import { createRng, type RngStream } from "@core/rng";
import { createGrayScottState, step as gsStep } from "@ias/reaction-diffusion";
import {
  cellIndex,
  computeSubstrateTotals,
  updateSolarForcing,
  type ConservationAudit,
  type ElementalTotals,
  type SubstrateState,
} from "./substrate";

export interface TectonicPlate {
  readonly id: number;
  readonly cx: number;
  readonly cy: number;
  readonly vx: number;
  readonly vy: number;
  readonly baseBuoyancy: number;
}

export interface GeologyConfig {
  readonly plateCount: number;
  /** Number of tectonic pulses in Epoch 0 (default 24). */
  readonly tectonicSteps: number;
  /** Number of hydrologic weathering/erosion steps in Epoch 1 (default 45). */
  readonly hydrologySteps: number;
  /** Initial uniform crustal mineral stocks locked in unweathered bedrock. */
  readonly initialCrustN: number;
  readonly initialCrustP: number;
  /** Initial bedrock baseline height (normalized elevation units, ~0.35). */
  readonly initialBedrock: number;
  /** Uplift amplitude per tectonic step. */
  readonly upliftRate: number;
  /** Fluvial bedrock weathering rate per unit stream power. */
  readonly erosionRate: number;
  /** Sediment transport fraction along downhill water flow. */
  readonly sedimentTransportRate: number;
  /** Adiabatic lapse rate in Celsius per unit elevation. */
  readonly lapseRateCPerUnit: number;
  /** Amplitude of IAS reaction-diffusion initial relief (normalized elevation units). */
  readonly iasReliefAmplitude: number;
}

export const DEFAULT_GEOLOGY_CONFIG: GeologyConfig = {
  plateCount: 5,
  tectonicSteps: 24,
  hydrologySteps: 45,
  initialCrustN: 3.1,
  initialCrustP: 1.25,
  initialBedrock: 0.36,
  upliftRate: 0.034,
  erosionRate: 0.028,
  sedimentTransportRate: 0.22,
  lapseRateCPerUnit: 17.5,
  iasReliefAmplitude: 0.62,
};

export interface GeologyState {
  readonly config: GeologyConfig;
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly plates: readonly TectonicPlate[];
  /** Plate ownership per cell (0..plateCount-1). */
  readonly plateId: Int16Array;
  /** Solid unweathered rock thickness per cell. */
  readonly bedrock: Float64Array;
  /** Weathered loose mineral soil / alluvium thickness per cell. */
  readonly sediment: Float64Array;
  /** Total surface elevation = bedrock + sediment (attached to substrate.elevation). */
  readonly elevation: Float64Array;
  /** Signed elevation change from the most recent geologic step (+ uplift / deposition, - erosion / subsidence). */
  readonly lastElevationDelta: Float64Array;
  /** Convergent tectonic stress in [-1, 1] (>0 mountain uplift / volcanism, <0 rift basin). */
  readonly tectonicStress: Float64Array;
  /** Unweathered mineral N and P locked in bedrock until water weathers them. */
  readonly crustMineralN: Float64Array;
  readonly crustMineralP: Float64Array;
  /** Accumulated downhill water discharge per cell on the most recent hydrology step. */
  readonly waterFlux: Float64Array;
  /** Local steepest downhill elevation drop (for waterfalls & stream power). */
  readonly maxSlope: Float64Array;
  /** Orographic moisture factor (>1 windward rain, <0.6 leeward rain shadow). */
  readonly rainShadow: Float64Array;
  /** Reference initial total rock mass = sum(bedrock + sediment) for conservation audit. */
  readonly initialRockMass: number;
  /** Cumulative sum of |Δelevation| across all cells since t=0. */
  cumulativeElevationChange: number;
  tectonicTick: number;
  hydrologyTick: number;
}

export type GeologicEventKind = "uplift" | "subsidence" | "erosion_surge";

export interface GeologyAudit extends ConservationAudit {
  readonly driftRockMass: number;
}

/**
 * Returns ElementalTotals contribution of unweathered minerals locked inside bedrock
 * so full-world conservation audits include bedrock -> soil weathering seamlessly.
 */
export function computeCrustalMineralTotals(geo: GeologyState): ElementalTotals {
  let totalN = 0;
  let totalP = 0;
  for (let i = 0; i < geo.size; i++) {
    totalN += geo.crustMineralN[i]!;
    totalP += geo.crustMineralP[i]!;
  }
  return {
    totalC: 0,
    totalN,
    totalP,
    totalH2o: 0,
    totalORedox: 0,
    storedChemicalEnergy: 0,
  };
}

export function sumElementalTotals(a: ElementalTotals, b: ElementalTotals): ElementalTotals {
  return {
    totalC: a.totalC + b.totalC,
    totalN: a.totalN + b.totalN,
    totalP: a.totalP + b.totalP,
    totalH2o: a.totalH2o + b.totalH2o,
    totalORedox: a.totalORedox + b.totalORedox,
    storedChemicalEnergy: a.storedChemicalEnergy + b.storedChemicalEnergy,
  };
}

/** Normalized [0,1] relief from the IAS Gray-Scott reaction-diffusion engine (deterministic). */
function computeIasRelief(width: number, height: number, rng: RngStream): Float64Array {
  const res = Math.max(width, height);
  const gs = createGrayScottState(res, rng);
  const params = { feedRate: 0.0367, killRate: 0.0649, diffusionU: 0.16, diffusionV: 0.08 };
  for (let s = 0; s < 700; s++) gsStep(gs, params);
  // Smooth twice so cells form broad terraces rather than single-cell spikes.
  let f = gs.v;
  for (let pass = 0; pass < 2; pass++) {
    const nf = new Float64Array(f.length);
    for (let y = 0; y < res; y++) {
      for (let x = 0; x < res; x++) {
        let sum = f[y * res + x]! * 2;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          sum += f[((y + dy + res) % res) * res + ((x + dx + res) % res)]!;
        }
        nf[y * res + x] = sum / 6;
      }
    }
    f = nf;
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < f.length; i++) {
    lo = Math.min(lo, f[i]!);
    hi = Math.max(hi, f[i]!);
  }
  const out = new Float64Array(width * height);
  const range = hi - lo;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[y * width + x] = range > 1e-4 ? (f[y * res + x]! - lo) / range : 0.5;
    }
  }
  return out;
}

/**
 * Initializes a barren mineral crust on top of an existing SubstrateState, zeroing
 * organic DOM and locking most N/P inside unweathered bedrock. Re-anchors the
 * substrate conservation ledger to include crustal mineral N/P.
 */
export function createBarrenGeology(
  substrate: SubstrateState,
  partial: Partial<GeologyConfig> = {},
): GeologyState {
  const config: GeologyConfig = { ...DEFAULT_GEOLOGY_CONFIG, ...partial };
  const { width, height } = substrate.config;
  const size = substrate.size;
  const rng = createRng(substrate.config.seed).child("drive-web-geology");

  // 1. Seed deterministic tectonic micro-plates
  const plates: TectonicPlate[] = [];
  for (let p = 0; p < config.plateCount; p++) {
    const angle = rng.next() * Math.PI * 2;
    const speed = 0.55 + rng.next() * 0.65;
    plates.push({
      id: p,
      cx: rng.next() * width,
      cy: rng.next() * height,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      baseBuoyancy: (rng.next() * 2 - 1) * 0.38,
    });
  }

  const plateId = new Int16Array(size);
  const bedrock = new Float64Array(size);
  const sediment = new Float64Array(size);
  const elevation = new Float64Array(size);
  const lastElevationDelta = new Float64Array(size);
  const tectonicStress = new Float64Array(size);
  const crustMineralN = new Float64Array(size);
  const crustMineralP = new Float64Array(size);
  const waterFlux = new Float64Array(size);
  const maxSlope = new Float64Array(size);
  const rainShadow = new Float64Array(size);

  // Assign Voronoi plate membership with subtle domain warp for organic curved mountain arcs
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = cellIndex(width, x, y);
      const wx = x + Math.sin((y / Math.max(1, height)) * Math.PI * 2.5 + substrate.config.seed * 0.17) * (width * 0.08);
      const wy = y + Math.cos((x / Math.max(1, width)) * Math.PI * 2.5 + substrate.config.seed * 0.29) * (height * 0.08);

      let bestId = 0;
      let bestDist = Infinity;
      for (const pl of plates) {
        const dx = wx - pl.cx;
        const dy = wy - pl.cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDist) {
          bestDist = d2;
          bestId = pl.id;
        }
      }
      plateId[idx] = bestId;

      // Barren initial micro-crust (nearly flat rock, zero sediment, zero DOM)
      const microRelief = (rng.next() * 2 - 1) * 0.018;
      bedrock[idx] = Math.max(0.08, config.initialBedrock + microRelief);
      sediment[idx] = 0;
      elevation[idx] = bedrock[idx]!;
      rainShadow[idx] = 1.0;

      // Lock mineral N and P inside bare rock; leave only trace dissolved dust on surface
      crustMineralN[idx] = config.initialCrustN * (0.85 + rng.next() * 0.3);
      crustMineralP[idx] = config.initialCrustP * (0.85 + rng.next() * 0.3);
      substrate.n[idx] = 0.08;
      substrate.p[idx] = 0.03;
      substrate.domCarb[idx] = 0;
      substrate.domProt[idx] = 0;
      substrate.domLipid[idx] = 0;
      // Start with moisture mostly in atmosphere/shallow film ready to condense into hydrology
      const totalCellWater = substrate.h2oSoil[idx]! + substrate.h2oVapor[idx]!;
      substrate.h2oSoil[idx] = totalCellWater * 0.62;
      substrate.h2oVapor[idx] = totalCellWater * 0.38;
    }
  }

  // Compute convergent/divergent boundary stress field across plate seams
  const rawStress = new Float64Array(size);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = cellIndex(width, x, y);
      const pA = plates[plateId[idx]!]!;
      let stress = pA.baseBuoyancy * 0.32;

      const dirs: readonly [number, number][] = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nIdx = cellIndex(width, nx, ny);
        const pB = plates[plateId[nIdx]!]!;
        if (pB.id !== pA.id) {
          // Relative velocity toward the boundary: positive = convergence (mountain uplift)
          const relVx = pA.vx - pB.vx;
          const relVy = pA.vy - pB.vy;
          const conv = relVx * dx + relVy * dy;
          stress += conv * 0.72;
        }
      }
      rawStress[idx] = stress;
    }
  }

  // Diffuse stress 3 passes so tectonic ridges have realistic broad foothills & valleys
  let curStress = rawStress;
  for (let pass = 0; pass < 3; pass++) {
    const nextStress = new Float64Array(size);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = cellIndex(width, x, y);
        let sum = curStress[idx]! * 2.0;
        let weight = 2.0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
            sum += curStress[cellIndex(width, nx, ny)]!;
            weight += 1.0;
          }
        }
        nextStress[idx] = sum / weight;
      }
    }
    curStress = nextStress;
  }

  // Normalize stress into [-1, 1]
  let maxAbsStress = 1e-6;
  for (let i = 0; i < size; i++) {
    const a = Math.abs(curStress[i]!);
    if (a > maxAbsStress) maxAbsStress = a;
  }
  for (let i = 0; i < size; i++) {
    tectonicStress[i] = curStress[i]! / maxAbsStress;
  }

  // IAS physics → initial relief: a Gray-Scott reaction-diffusion field (the same engine that
  // self-organizes the origin field) self-assembles discrete plateaus, ridges and basins.
  // Blended with plate stress; rock is re-centred to zero-mean so total mass is unchanged.
  const relief = computeIasRelief(width, height, rng.child("ias-relief"));
  let meanB = 0;
  for (let i = 0; i < size; i++) {
    bedrock[i] = bedrock[i]! + config.iasReliefAmplitude * (relief[i]! - 0.5) + 0.26 * tectonicStress[i]!;
    meanB += bedrock[i]!;
  }
  meanB /= size;
  const targetMean = config.initialBedrock;
  for (let i = 0; i < size; i++) {
    bedrock[i] = Math.min(1.65, Math.max(0.06, bedrock[i]! - meanB + targetMean));
    elevation[i] = bedrock[i]!;
  }

  let initialRockMass = 0;
  for (let i = 0; i < size; i++) initialRockMass += bedrock[i]! + sediment[i]!;

  // Attach elevation and lapse rate to substrate and re-anchor conservation ledger
  substrate.elevation = elevation;
  (substrate.config as { lapseRateCPerUnit?: number }).lapseRateCPerUnit = config.lapseRateCPerUnit;
  updateSolarForcing(substrate);

  const geo: GeologyState = {
    config,
    width,
    height,
    size,
    plates,
    plateId,
    bedrock,
    sediment,
    elevation,
    lastElevationDelta,
    tectonicStress,
    crustMineralN,
    crustMineralP,
    waterFlux,
    maxSlope,
    rainShadow,
    initialRockMass,
    cumulativeElevationChange: 0,
    tectonicTick: 0,
    hydrologyTick: 0,
  };

  const totals = computeSubstrateTotals(substrate, computeCrustalMineralTotals(geo));
  const ledger = substrate.ledger as {
    initialC: number;
    initialN: number;
    initialP: number;
    initialH2o: number;
    initialORedox: number;
    initialEnergy: number;
  };
  ledger.initialC = totals.totalC;
  ledger.initialN = totals.totalN;
  ledger.initialP = totals.totalP;
  ledger.initialH2o = totals.totalH2o;
  ledger.initialORedox = totals.totalORedox;
  ledger.initialEnergy = totals.storedChemicalEnergy;

  return geo;
}

/**
 * Advances tectonic uplift & basin subsidence by `steps` pulses.
 * Strictly conserves total rock volume sum(bedrock + sediment) via exact multi-pass
 * zero-mean uplift/subsidence + conservative thermal slope relaxation.
 * Supports ongoing dynamic plate-stress migration via `rateScale` (positive = uplift,
 * negative = rift subsidence/rebound).
 */
export function stepTectonics(
  geo: GeologyState,
  substrate: SubstrateState,
  steps = 1,
  rateScale = 1.0,
): void {
  const { width, height, size, bedrock, sediment, elevation, lastElevationDelta, tectonicStress, config } = geo;
  const delta = new Float64Array(size);
  const prevElev = Float64Array.from(elevation);
  const minRock = 0.04;
  const maxRock = 1.65;

  for (let s = 0; s < steps; s++) {
    const phase = geo.tectonicTick * 0.14;
    const waveWeight = geo.tectonicTick >= config.tectonicSteps ? 0.55 : 0.18;

    // 1. Proposed uplift/subsidence proportional to tectonic stress + slowly migrating plate-boundary wave
    for (let y = 0; y < height; y++) {
      const ny = (y / Math.max(1, height)) * Math.PI * 2;
      for (let x = 0; x < width; x++) {
        const i = cellIndex(width, x, y);
        const nx = (x / Math.max(1, width)) * Math.PI * 2;
        const drift = Math.sin(nx + phase) * Math.cos(ny - phase * 0.72) * waveWeight;
        const effStress = tectonicStress[i]! + drift;
        const cur = bedrock[i]!;
        let d = effStress * config.upliftRate * rateScale;
        if (cur + d < minRock) d = minRock - cur;
        if (cur + d > maxRock) d = maxRock - cur;
        delta[i] = d;
      }
    }

    // 2. Exact zero-mean rock conservation across cells with headroom (multi-pass so clamping never leaks mass)
    for (let pass = 0; pass < 6; pass++) {
      let sumDelta = 0;
      for (let i = 0; i < size; i++) sumDelta += delta[i]!;
      if (Math.abs(sumDelta) <= 1e-13) break;

      let eligible = 0;
      for (let i = 0; i < size; i++) {
        const next = bedrock[i]! + delta[i]!;
        if (sumDelta > 0 ? next > minRock + 1e-6 : next < maxRock - 1e-6) eligible++;
      }
      if (eligible === 0) break;
      const adj = sumDelta / eligible;
      for (let i = 0; i < size; i++) {
        const cur = bedrock[i]!;
        const next = cur + delta[i]!;
        if (sumDelta > 0 && next > minRock + 1e-6) {
          const take = Math.min(adj, next - minRock);
          delta[i] = delta[i]! - take;
        } else if (sumDelta < 0 && next < maxRock - 1e-6) {
          const add = Math.min(-adj, maxRock - next);
          delta[i] = delta[i]! + add;
        }
      }
    }

    for (let i = 0; i < size; i++) {
      bedrock[i] = bedrock[i]! + delta[i]!;
    }

    // 3. Conservative pairwise talus/isostatic diffusion (smooths sharp cliff edges while conserving rock)
    const diff = new Float64Array(size);
    const kSmooth = 0.036;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = cellIndex(width, x, y);
        if (x + 1 < width) {
          const j = cellIndex(width, x + 1, y);
          const f = kSmooth * (bedrock[i]! - bedrock[j]!);
          diff[i] = diff[i]! - f;
          diff[j] = diff[j]! + f;
        }
        if (y + 1 < height) {
          const j = cellIndex(width, x, y + 1);
          const f = kSmooth * (bedrock[i]! - bedrock[j]!);
          diff[i] = diff[i]! - f;
          diff[j] = diff[j]! + f;
        }
      }
    }
    for (let i = 0; i < size; i++) {
      bedrock[i] = bedrock[i]! + diff[i]!;
      elevation[i] = bedrock[i]! + sediment[i]!;
    }
    geo.tectonicTick += 1;
  }

  for (let i = 0; i < size; i++) {
    const de = elevation[i]! - prevElev[i]!;
    lastElevationDelta[i] = de;
    geo.cumulativeElevationChange += Math.abs(de);
  }

  updateSolarForcing(substrate);
}

/**
 * Advances orographic rainfall, downhill river runoff, bedrock weathering, sediment
 * transport, wet-slope landslides, and alluvial N/P deposition by `steps` geologic ticks.
 * Strictly conserves rock mass, water, N, P, C, O2-redox, and energy (< 1e-9 drift).
 */
export function stepHydrology(
  geo: GeologyState,
  substrate: SubstrateState,
  steps = 1,
  rateScale = 1.0,
): void {
  const {
    width,
    height,
    size,
    bedrock,
    sediment,
    elevation,
    lastElevationDelta,
    crustMineralN,
    crustMineralP,
    waterFlux,
    maxSlope,
    rainShadow,
    config,
  } = geo;

  const prevElev = Float64Array.from(elevation);
  const order = new Int32Array(size);
  for (let i = 0; i < size; i++) order[i] = i;

  for (let s = 0; s < steps; s++) {
    // 1. Orographic moisture sweep (prevailing west -> east wind across mountain ridges)
    for (let y = 0; y < height; y++) {
      let prevE = elevation[cellIndex(width, 0, y)]!;
      let airMoisture = 1.0;
      for (let x = 0; x < width; x++) {
        const idx = cellIndex(width, x, y);
        const elev = elevation[idx]!;
        const rise = elev - prevE;
        prevE = elev;

        if (rise > 0) {
          // Windward lift condenses vapor strongly and depletes downwind plume
          const boost = Math.min(2.2, 1.0 + rise * 7.5);
          rainShadow[idx] = Math.max(0.35, airMoisture * boost);
          airMoisture = Math.max(0.32, airMoisture - rise * 1.45);
        } else {
          // Leeward descent dries out (rain shadow), then recovers slowly over low basins
          rainShadow[idx] = Math.max(0.32, airMoisture * (0.9 + rise * 0.8));
          const evapRecovery = substrate.h2oSoil[idx]! > 9.5 ? 0.14 : 0.045;
          airMoisture = Math.min(1.15, airMoisture + evapRecovery);
        }

        // Exact conservative vapor <-> soil water exchange modulated by orographic rainShadow
        const tempC = substrate.temperatureC[idx]!;
        const evapT = Math.max(0.08, Math.min(1.5, (tempC + 8) / 28));
        const evap = Math.min(substrate.h2oSoil[idx]!, substrate.h2oSoil[idx]! * 0.032 * evapT);
        const cond = Math.min(substrate.h2oVapor[idx]!, substrate.h2oVapor[idx]! * 0.095 * rainShadow[idx]!);
        substrate.h2oSoil[idx] = substrate.h2oSoil[idx]! - evap + cond;
        substrate.h2oVapor[idx] = substrate.h2oVapor[idx]! + evap - cond;
      }
    }

    // Conservative vapor advection/diffusion so evaporated basin moisture returns to mountain slopes
    const vDelta = new Float64Array(size);
    const kVap = 0.09;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = cellIndex(width, x, y);
        const rx = (x + 1) % width;
        const jx = cellIndex(width, rx, y);
        const fx = kVap * (substrate.h2oVapor[i]! - substrate.h2oVapor[jx]!);
        vDelta[i] = vDelta[i]! - fx;
        vDelta[jx] = vDelta[jx]! + fx;
        if (y + 1 < height) {
          const jy = cellIndex(width, x, y + 1);
          const fy = kVap * (substrate.h2oVapor[i]! - substrate.h2oVapor[jy]!);
          vDelta[i] = vDelta[i]! - fy;
          vDelta[jy] = vDelta[jy]! + fy;
        }
      }
    }
    for (let i = 0; i < size; i++) {
      substrate.h2oVapor[i] = Math.max(0, substrate.h2oVapor[i]! + vDelta[i]!);
    }

    // 2. Sort cells from highest hydraulic head (elevation + water film) to lowest
    waterFlux.fill(0);
    maxSlope.fill(0);
    order.sort((a, b) => {
      const ha = elevation[a]! + substrate.h2oSoil[a]! * 0.008;
      const hb = elevation[b]! + substrate.h2oSoil[b]! * 0.008;
      return hb - ha;
    });

    // 3. Downhill river flow, bedrock weathering, sediment & mineral transport, and wet-slope landslides
    for (let k = 0; k < size; k++) {
      const idx = order[k]!;
      const gx = idx % width;
      const gy = Math.floor(idx / width);
      const curElev = elevation[idx]!;
      const curHead = curElev + substrate.h2oSoil[idx]! * 0.008;

      // Find all strictly lower 4-neighbors and steepest slope
      let sumDrop = 0;
      let steepest = 0;
      let steepestDst = -1;
      const lowerIds: number[] = [];
      const lowerDrops: number[] = [];

      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nIdx = cellIndex(width, nx, ny);
        const nHead = elevation[nIdx]! + substrate.h2oSoil[nIdx]! * 0.008;
        const drop = curHead - nHead;
        if (drop > 0.001) {
          lowerIds.push(nIdx);
          lowerDrops.push(drop);
          sumDrop += drop;
          const elevDrop = Math.max(0, curElev - elevation[nIdx]!);
          if (elevDrop > steepest) {
            steepest = elevDrop;
            steepestDst = nIdx;
          }
        }
      }

      maxSlope[idx] = steepest;
      if (lowerIds.length === 0 || sumDrop <= 0) continue;

      // Bare bedrock retains less water than deep alluvial soil, so rain runs off mountains fast
      const retention = 4.6 + Math.min(4.8, sediment[idx]! * 24.0);
      const excessWater = Math.max(0, substrate.h2oSoil[idx]! - retention);
      const totalOutflow = Math.min(excessWater * 0.42, substrate.h2oSoil[idx]! * 0.35);

      if (totalOutflow > 1e-9) {
        // Accumulate local discharge (local runoff + incoming upstream flux)
        const localDischarge = waterFlux[idx]! + totalOutflow;
        const streamPower = localDischarge * Math.max(0.015, steepest);

        // Weather solid bedrock -> loose sediment + release crustal N & P into soil!
        const availRock = Math.max(0, bedrock[idx]! - 0.04);
        const weathered = Math.min(availRock * 0.18, config.erosionRate * rateScale * streamPower);
        if (weathered > 1e-12) {
          bedrock[idx] = bedrock[idx]! - weathered;
          sediment[idx] = sediment[idx]! + weathered;
          // Release proportional crustal N & P locked in weathered rock (exact 1:1 conservation)
          const weatherFrac = Math.min(0.28, (weathered / Math.max(0.05, bedrock[idx]! + weathered)) * 6.5);
          const relN = crustMineralN[idx]! * weatherFrac;
          const relP = crustMineralP[idx]! * weatherFrac;
          crustMineralN[idx] = crustMineralN[idx]! - relN;
          crustMineralP[idx] = crustMineralP[idx]! - relP;
          substrate.n[idx] = substrate.n[idx]! + relN;
          substrate.p[idx] = substrate.p[idx]! + relP;
        }

        // Compute downhill sediment & dissolved mineral transport (only moves when slope is meaningful)
        const transportFrac = Math.min(0.42, config.sedimentTransportRate * rateScale * Math.min(2.4, streamPower * 3.5));
        const sedOut = sediment[idx]! * transportFrac;
        const nOut = substrate.n[idx]! * transportFrac * 0.55;
        const pOut = substrate.p[idx]! * transportFrac * 0.55;

        // Exact pairwise transfers to lower neighbors proportional to hydraulic drop
        for (let j = 0; j < lowerIds.length; j++) {
          const dst = lowerIds[j]!;
          const share = lowerDrops[j]! / sumDrop;
          const wFlow = totalOutflow * share;
          const sFlow = sedOut * share;
          const nFlow = nOut * share;
          const pFlow = pOut * share;

          substrate.h2oSoil[idx] = substrate.h2oSoil[idx]! - wFlow;
          substrate.h2oSoil[dst] = substrate.h2oSoil[dst]! + wFlow;
          waterFlux[dst] = waterFlux[dst]! + wFlow;

          sediment[idx] = sediment[idx]! - sFlow;
          sediment[dst] = sediment[dst]! + sFlow;

          substrate.n[idx] = substrate.n[idx]! - nFlow;
          substrate.n[dst] = substrate.n[dst]! + nFlow;

          substrate.p[idx] = substrate.p[idx]! - pFlow;
          substrate.p[dst] = substrate.p[dst]! + pFlow;
        }
      }

      // 4. Conserved critical-slope landslide / talus slumping (wet cliffs fail earlier!)
      const critAngle = substrate.h2oSoil[idx]! > 9.5 ? 0.13 : 0.18;
      if (steepestDst >= 0 && steepest > critAngle) {
        const excessSlope = steepest - critAngle;
        const sedSlump = Math.min(sediment[idx]! * 0.45, excessSlope * 0.22 * rateScale);
        if (sedSlump > 1e-12) {
          sediment[idx] = sediment[idx]! - sedSlump;
          sediment[steepestDst] = sediment[steepestDst]! + sedSlump;
        }
        const availCliff = Math.max(0, bedrock[idx]! - 0.05);
        const rockSlump = Math.min(availCliff * 0.12, excessSlope * 0.085 * rateScale);
        if (rockSlump > 1e-12) {
          bedrock[idx] = bedrock[idx]! - rockSlump;
          sediment[steepestDst] = sediment[steepestDst]! + rockSlump;
          const wFrac = Math.min(0.2, (rockSlump / Math.max(0.05, bedrock[idx]! + rockSlump)) * 4.5);
          const relN = crustMineralN[idx]! * wFrac;
          const relP = crustMineralP[idx]! * wFrac;
          crustMineralN[idx] = crustMineralN[idx]! - relN;
          crustMineralP[idx] = crustMineralP[idx]! - relP;
          substrate.n[steepestDst] = substrate.n[steepestDst]! + relN;
          substrate.p[steepestDst] = substrate.p[steepestDst]! + relP;
        }
      }
    }

    // Refresh elevation = bedrock + sediment
    for (let i = 0; i < size; i++) {
      elevation[i] = bedrock[i]! + sediment[i]!;
    }
    geo.hydrologyTick += 1;
  }

  for (let i = 0; i < size; i++) {
    const de = elevation[i]! - prevElev[i]!;
    lastElevationDelta[i] = de;
    geo.cumulativeElevationChange += Math.abs(de);
  }

  updateSolarForcing(substrate);
}

/**
 * Triggers an immediate conserved geologic event (mountain-building orogeny,
 * crustal rift subsidence, or monsoon canyon-carving erosion surge).
 * Strictly conserves rock mass and all 6 chemical/energy pools (< 1e-9 drift).
 */
export function triggerGeologicEvent(
  geo: GeologyState,
  substrate: SubstrateState,
  kind: GeologicEventKind,
): void {
  if (kind === "uplift") {
    stepTectonics(geo, substrate, 4, 1.35);
  } else if (kind === "subsidence") {
    stepTectonics(geo, substrate, 4, -1.15);
  } else {
    stepHydrology(geo, substrate, 6, 1.85);
  }
}

/** Audits exact rock mass + 6-pool elemental/energy conservation across geology + substrate + extra biomass/structures. */
export function auditGeologyConservation(
  geo: GeologyState,
  substrate: SubstrateState,
  extraBiomass?: ElementalTotals,
  tolerance = 1e-9,
  extraRockMass = 0,
): GeologyAudit {
  let rockMass = extraRockMass;
  for (let i = 0; i < geo.size; i++) {
    rockMass += geo.bedrock[i]! + geo.sediment[i]!;
  }
  const driftRockMass = rockMass - geo.initialRockMass;

  const crustal = computeCrustalMineralTotals(geo);
  const combinedExtra = extraBiomass ? sumElementalTotals(crustal, extraBiomass) : crustal;
  const now = computeSubstrateTotals(substrate, combinedExtra);
  const driftC = now.totalC - substrate.ledger.initialC;
  const driftN = now.totalN - substrate.ledger.initialN;
  const driftP = now.totalP - substrate.ledger.initialP;
  const driftH2o = now.totalH2o - substrate.ledger.initialH2o;
  const driftORedox = now.totalORedox - substrate.ledger.initialORedox;
  const expectedEnergy =
    substrate.ledger.initialEnergy +
    substrate.ledger.cumulativeSolarFixed -
    substrate.ledger.cumulativeHeatDissipated;
  const driftEnergy = now.storedChemicalEnergy - expectedEnergy;

  const maxAbsDrift = Math.max(
    Math.abs(driftRockMass),
    Math.abs(driftC),
    Math.abs(driftN),
    Math.abs(driftP),
    Math.abs(driftH2o),
    Math.abs(driftORedox),
    Math.abs(driftEnergy),
  );

  return {
    driftRockMass,
    driftC,
    driftN,
    driftP,
    driftH2o,
    driftORedox,
    driftEnergy,
    maxAbsDrift,
    passed: maxAbsDrift < tolerance,
  };
}
