/**
 * PROVENANCE: verbatim-logic port from the same source workspace as
 * `@ecology/driveWeb.ts` (see that file's header) -- `substrate.ts`,
 * `exegesis-unified`, branch `drive-web-w1`, commit `79f35e4`. First
 * module of the `drive-web-w1` world-genesis chain
 * (substrate -> geology -> plants -> animals -> functional-web ->
 * humanoid -> genesis) being ported per the integration plan at
 * `docs/design/drive-web-world-integration-plan.md` (option C: a
 * pre-game world-history generator, run once offline and translated
 * into this project's own `sites.ts`/`Knot` representation -- NOT a
 * live per-tick substrate this project's `Npc`s run on). This module
 * and its siblings are ported as a standalone, not-yet-wired chain;
 * the translation layer that actually connects a genesis run's output
 * to `Npc`/`Knot` is separate, later work, not attempted here.
 *
 * Depends on `@cosmos/index`'s `insolationAt`, whose `axialTiltRadians`/
 * `orbitalPhaseRadians` parameters and `canopyLight` function were
 * ported into this project's `cosmos/index.ts` in the same increment
 * as this file, for exactly this dependency (see that file's own
 * provenance note on `InsolationOptions.axialTiltRadians`).
 *
 * Original header follows, unchanged:
 *
 * Chemically Robust 6-Pool Conserved Biogeochemical Substrate (Phase W1).
 *
 * Tracks six closed-loop elemental/molecular pools per spatial cell:
 *   1. CO2      — atmospheric/dissolved carbon
 *   2. O2       — atmospheric/dissolved oxygen
 *   3. H2O      — split into soil moisture (`h2oSoil`) and atmospheric vapor (`h2oVapor`)
 *   4. N        — bioavailable soil nitrogen (for proteins & N-rich defenses)
 *   5. P        — bioavailable soil phosphorus/minerals (for ATP, seeds, reproduction)
 *   6. DOM      — dead organic matter split into `domCarb`, `domProt`, `domLipid`
 *
 * Stoichiometry (exact molar conservation of C, N, P, H2O, O2-redox, and Energy):
 *   - Photosynthesis: 1 CO2 + 1 H2O + E_CARB (solar) -> 1 Carb + 1 O2
 *   - Protein synth : 1 Carb + N_PER_PROT N + P_PER_PROT P + PROT_RESP_COST*(Carb+O2 -> CO2+H2O+Heat)
 *                     -> 1 Prot (carries 1 C, 1 H2O_fixed, N_PER_PROT N, P_PER_PROT P, E_PROT)
 *   - Lipid synth   : LIPID_CARB_COST (2.2) Carb + 0.2 O2
 *                     -> 1 Lipid (2.0 C, 2.0 H2O_fixed, E_LIPID=2.0) + 0.2 CO2 + 0.2 H2O + 0.2 Heat
 *   - Decomposer    : DOM_carb + O2 -> CO2 + H2O + Heat
 *                     DOM_prot + O2 -> CO2 + H2O + N_PER_PROT N + P_PER_PROT P + Heat
 *                     DOM_lipid + 2 O2 -> 2 CO2 + 2 H2O + 2 Heat
 *
 * Strictly deterministic: seeded RNG at t=0 only; zero runtime probability rolls;
 * exact pairwise finite-volume face fluxes for zero transport drift.
 */

import { createRng, type Seed } from "@core/rng";
import { insolationAt } from "@cosmos/index";

export const STOICHIOMETRY = {
  /** Carbon, fixed water, O2-equivalent, and chemical energy per unit Carb. */
  C_PER_CARB: 1.0,
  H2O_PER_CARB: 1.0,
  O2_PER_CARB: 1.0,
  E_PER_CARB: 1.0,

  /** Nitrogen and phosphorus embedded per unit Protein (plus 1.0 C, 1.0 H2O, 1.0 E). */
  C_PER_PROT: 1.0,
  H2O_PER_PROT: 1.0,
  O2_PER_PROT: 1.0,
  E_PER_PROT: 1.0,
  N_PER_PROT: 0.16,
  P_PER_PROT: 0.02,
  /** Extra Carb respired to heat per unit Protein synthesized. */
  PROT_SYNTH_RESP_CARB: 0.15,

  /** Lipids cost 2.2 Carb: 2.0 stored in energy-dense lipid + 0.2 respired as synthesis heat. */
  LIPID_CARB_COST: 2.2,
  C_PER_LIPID: 2.0,
  H2O_PER_LIPID: 2.0,
  O2_PER_LIPID: 2.0,
  E_PER_LIPID: 2.0,
  LIPID_SYNTH_RESP_CARB: 0.2,
} as const;

export interface SubstrateConfig {
  readonly width: number;
  readonly height: number;
  readonly seed: Seed;
  /** Planetary spin period in ticks (day/night cycle). */
  readonly rotationPeriodTicks: number;
  /** Orbital period in ticks (seasonal cycle when axialTiltRadians > 0). */
  readonly orbitalPeriodTicks: number;
  /** Planetary axial tilt in radians (default 0.41 rad ~ 23.5 deg). */
  readonly axialTiltRadians: number;
  /** Nominal orbital distance (referenceDistance = distanceToStar unless overridden). */
  readonly distanceToStar: number;
  readonly referenceDistance: number;
  /** Ambient night irradiance floor (default 0.02). */
  readonly nightFloor: number;
  /** Mean initial pool stocks per cell. */
  readonly initialCo2: number;
  readonly initialO2: number;
  readonly initialH2oSoil: number;
  readonly initialH2oVapor: number;
  readonly initialN: number;
  readonly initialP: number;
  readonly initialDomCarb: number;
  readonly initialDomProt: number;
  readonly initialDomLipid: number;
  /** Spatial heterogeneity amplitude in [0, 0.5] applied at t=0. */
  readonly heterogeneity: number;
  /** Conservative diffusion coefficients per tick (<= 0.12 for explicit stability). */
  readonly diffGas: number;
  readonly diffVapor: number;
  readonly diffSoilWater: number;
  readonly diffMinerals: number;
  /** Hydrologic exchange rates per tick. */
  readonly evaporationRate: number;
  readonly condensationRate: number;
  /** Aerobic decomposer mineralization rate per tick (DOM -> inorganic pools). */
  readonly decompositionRate: number;
  /** Optional adiabatic temperature drop in Celsius per unit elevation (default 0 = flat). */
  readonly lapseRateCPerUnit?: number;
}

export const DEFAULT_SUBSTRATE_CONFIG: SubstrateConfig = {
  width: 8,
  height: 8,
  seed: 42,
  rotationPeriodTicks: 24,
  orbitalPeriodTicks: 240,
  axialTiltRadians: 0.41,
  distanceToStar: 1.0,
  referenceDistance: 1.0,
  nightFloor: 0.02,
  initialCo2: 12.0,
  initialO2: 14.0,
  initialH2oSoil: 10.0,
  initialH2oVapor: 2.0,
  initialN: 3.0,
  initialP: 1.2,
  initialDomCarb: 0.6,
  initialDomProt: 0.25,
  initialDomLipid: 0.08,
  heterogeneity: 0.18,
  diffGas: 0.08,
  diffVapor: 0.07,
  diffSoilWater: 0.03,
  diffMinerals: 0.01,
  evaporationRate: 0.015,
  condensationRate: 0.04,
  decompositionRate: 0.02,
  lapseRateCPerUnit: 0,
};

export interface SubstrateLedger {
  readonly initialC: number;
  readonly initialN: number;
  readonly initialP: number;
  readonly initialH2o: number;
  readonly initialORedox: number;
  readonly initialEnergy: number;
  cumulativeSolarFixed: number;
  cumulativeHeatDissipated: number;
}

export interface SubstrateState {
  readonly config: SubstrateConfig;
  readonly size: number;
  tick: number;
  /** Cached per-cell sky irradiance & ambient temperature (Celsius) for current tick. */
  readonly skyLight: Float64Array;
  readonly temperatureC: Float64Array;
  /** Optional elevation field attached by geology.ts (meters-normalized [0..1.4]). */
  elevation?: Float64Array;
  /** Conserved chemical pools per cell. */
  readonly co2: Float64Array;
  readonly o2: Float64Array;
  readonly h2oSoil: Float64Array;
  readonly h2oVapor: Float64Array;
  readonly n: Float64Array;
  readonly p: Float64Array;
  readonly domCarb: Float64Array;
  readonly domProt: Float64Array;
  readonly domLipid: Float64Array;
  /** Energy & elemental reference ledger. */
  readonly ledger: SubstrateLedger;
}

export interface ElementalTotals {
  readonly totalC: number;
  readonly totalN: number;
  readonly totalP: number;
  readonly totalH2o: number;
  readonly totalORedox: number;
  readonly storedChemicalEnergy: number;
}

export interface ConservationAudit {
  readonly driftC: number;
  readonly driftN: number;
  readonly driftP: number;
  readonly driftH2o: number;
  readonly driftORedox: number;
  readonly driftEnergy: number;
  readonly maxAbsDrift: number;
  readonly passed: boolean;
}

export function cellIndex(width: number, x: number, y: number): number {
  return y * width + x;
}

/**
 * Temperature response factor in [0, 1] peaking near 22 C and dropping
 * smoothly toward freezing (0 C) or extreme heat (48 C).
 */
export function thermalFactor(tempC: number): number {
  if (tempC <= -2 || tempC >= 50) return 0.02;
  const opt = 22;
  const width = tempC < opt ? 14 : 16;
  const z = (tempC - opt) / width;
  return Math.max(0.02, Math.exp(-0.5 * z * z));
}

export function computeSubstrateTotals(
  state: SubstrateState,
  extraBiomass?: ElementalTotals,
): ElementalTotals {
  let c = extraBiomass?.totalC ?? 0, cComp = 0;
  let n = extraBiomass?.totalN ?? 0, nComp = 0;
  let p = extraBiomass?.totalP ?? 0, pComp = 0;
  let h2o = extraBiomass?.totalH2o ?? 0, hComp = 0;
  let oRedox = extraBiomass?.totalORedox ?? 0, oComp = 0;
  let energy = extraBiomass?.storedChemicalEnergy ?? 0, eComp = 0;

  for (let i = 0; i < state.size; i++) {
    const dc = state.domCarb[i]!;
    const dp = state.domProt[i]!;
    const dl = state.domLipid[i]!;
    const orgC = dc * STOICHIOMETRY.C_PER_CARB + dp * STOICHIOMETRY.C_PER_PROT + dl * STOICHIOMETRY.C_PER_LIPID;
    const orgH2o = dc * STOICHIOMETRY.H2O_PER_CARB + dp * STOICHIOMETRY.H2O_PER_PROT + dl * STOICHIOMETRY.H2O_PER_LIPID;
    const orgO2 = dc * STOICHIOMETRY.O2_PER_CARB + dp * STOICHIOMETRY.O2_PER_PROT + dl * STOICHIOMETRY.O2_PER_LIPID;
    const orgE = dc * STOICHIOMETRY.E_PER_CARB + dp * STOICHIOMETRY.E_PER_PROT + dl * STOICHIOMETRY.E_PER_LIPID;

    // Kahan compensated summation prevents rounding error across 10,000+ cells
    let y = (state.co2[i]! + orgC) - cComp; let t = c + y; cComp = (t - c) - y; c = t;
    y = (state.n[i]! + dp * STOICHIOMETRY.N_PER_PROT) - nComp; t = n + y; nComp = (t - n) - y; n = t;
    y = (state.p[i]! + dp * STOICHIOMETRY.P_PER_PROT) - pComp; t = p + y; pComp = (t - p) - y; p = t;
    y = (state.h2oSoil[i]! + state.h2oVapor[i]! + orgH2o) - hComp; t = h2o + y; hComp = (t - h2o) - y; h2o = t;
    y = (state.o2[i]! - orgO2) - oComp; t = oRedox + y; oComp = (t - oRedox) - y; oRedox = t;
    y = orgE - eComp; t = energy + y; eComp = (t - energy) - y; energy = t;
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

/** Updates `skyLight` and `temperatureC` for the current tick using `cosmos/index.ts`. */
export function updateSolarForcing(state: SubstrateState): void {
  const { width, height, rotationPeriodTicks, orbitalPeriodTicks, axialTiltRadians, distanceToStar, referenceDistance, nightFloor } =
    state.config;
  const orbitalPhaseRadians =
    orbitalPeriodTicks > 0 ? ((state.tick % orbitalPeriodTicks) / orbitalPeriodTicks) * 2 * Math.PI : 0;

  for (let y = 0; y < height; y++) {
    // Latitude in [-pi/2, +pi/2] for baseline climate gradient (poles cooler than equator).
    const latFrac = height > 1 ? (y + 0.5) / height - 0.5 : 0;
    const latCos = Math.cos(latFrac * Math.PI);
    const seasonalLatShift = Math.sin(latFrac * Math.PI) * Math.sin(orbitalPhaseRadians) * axialTiltRadians;

    for (let x = 0; x < width; x++) {
      const idx = cellIndex(width, x, y);
      // Use max(width, height) as angular scale if square, or map x to width and y to height cleanly:
      const yScaled = height > 1 ? (y / height) * width : 0;
      const sky = insolationAt(x, yScaled, {
        resolution: width,
        rotationPeriodTicks,
        tick: state.tick,
        distanceToStar,
        referenceDistance,
        nightFloor,
        axialTiltRadians,
        orbitalPhaseRadians,
      });
      state.skyLight[idx] = sky;
      // Deterministic temperature from latitude + season + instantaneous solar heating - elevation lapse rate.
      const lapse = (state.config.lapseRateCPerUnit ?? 0) * (state.elevation ? state.elevation[idx]! : 0);
      state.temperatureC[idx] = 2 + 22 * latCos + 18 * seasonalLatShift + 8 * sky - lapse;
    }
  }
}

export function createSubstrate(partial: Partial<SubstrateConfig> = {}): SubstrateState {
  const config: SubstrateConfig = { ...DEFAULT_SUBSTRATE_CONFIG, ...partial };
  const size = config.width * config.height;
  const rng = createRng(config.seed).child("drive-web-substrate");

  const skyLight = new Float64Array(size);
  const temperatureC = new Float64Array(size);
  const co2 = new Float64Array(size);
  const o2 = new Float64Array(size);
  const h2oSoil = new Float64Array(size);
  const h2oVapor = new Float64Array(size);
  const n = new Float64Array(size);
  const p = new Float64Array(size);
  const domCarb = new Float64Array(size);
  const domProt = new Float64Array(size);
  const domLipid = new Float64Array(size);

  const het = Math.max(0, Math.min(0.5, config.heterogeneity));
  const jitter = () => 1 + (rng.next() * 2 - 1) * het;

  for (let i = 0; i < size; i++) {
    co2[i] = Math.max(0, config.initialCo2 * jitter());
    o2[i] = Math.max(0, config.initialO2 * jitter());
    h2oSoil[i] = Math.max(0, config.initialH2oSoil * jitter());
    h2oVapor[i] = Math.max(0, config.initialH2oVapor * jitter());
    n[i] = Math.max(0, config.initialN * jitter());
    p[i] = Math.max(0, config.initialP * jitter());
    domCarb[i] = Math.max(0, config.initialDomCarb * jitter());
    domProt[i] = Math.max(0, config.initialDomProt * jitter());
    domLipid[i] = Math.max(0, config.initialDomLipid * jitter());
  }

  const ledger: SubstrateLedger = {
    initialC: 0,
    initialN: 0,
    initialP: 0,
    initialH2o: 0,
    initialORedox: 0,
    initialEnergy: 0,
    cumulativeSolarFixed: 0,
    cumulativeHeatDissipated: 0,
  };

  const state: SubstrateState = {
    config,
    size,
    tick: 0,
    skyLight,
    temperatureC,
    co2,
    o2,
    h2oSoil,
    h2oVapor,
    n,
    p,
    domCarb,
    domProt,
    domLipid,
    ledger,
  };

  updateSolarForcing(state);
  const init = computeSubstrateTotals(state);
  (state.ledger as {
    initialC: number;
    initialN: number;
    initialP: number;
    initialH2o: number;
    initialORedox: number;
    initialEnergy: number;
  }).initialC = init.totalC;
  (state.ledger as { initialN: number }).initialN = init.totalN;
  (state.ledger as { initialP: number }).initialP = init.totalP;
  (state.ledger as { initialH2o: number }).initialH2o = init.totalH2o;
  (state.ledger as { initialORedox: number }).initialORedox = init.totalORedox;
  (state.ledger as { initialEnergy: number }).initialEnergy = init.storedChemicalEnergy;

  return state;
}

/**
 * Exact pairwise finite-volume toroidal diffusion: for every undirected edge
 * `(a, b)`, adds `J` to `b` and subtracts the identical `J` from `a`,
 * guaranteeing machine-precision total mass conservation.
 */
function diffuseConservative(field: Float64Array, width: number, height: number, rate: number): void {
  if (rate <= 0 || width * height <= 1) return;
  const r = Math.min(0.12, rate);
  const delta = new Float64Array(field.length);

  for (let y = 0; y < height; y++) {
    const yNext = (y + 1) % height;
    for (let x = 0; x < width; x++) {
      const xNext = (x + 1) % width;
      const i = y * width + x;
      // Horizontal face (i -> right)
      if (width > 1) {
        const right = y * width + xNext;
        const fluxX = r * (field[i]! - field[right]!);
        delta[i] = delta[i]! - fluxX;
        delta[right] = delta[right]! + fluxX;
      }
      // Vertical face (i -> down)
      if (height > 1) {
        const down = yNext * width + x;
        const fluxY = r * (field[i]! - field[down]!);
        delta[i] = delta[i]! - fluxY;
        delta[down] = delta[down]! + fluxY;
      }
    }
  }

  for (let i = 0; i < field.length; i++) {
    field[i] = Math.max(0, field[i]! + delta[i]!);
  }
}

/**
 * Advances abiotic substrate physics by one deterministic tick:
 *  1. Solar irradiance & temperature forcing
 *  2. Hydrologic evaporation <-> condensation loop (conserves H2O)
 *  3. Aerobic decomposer mineralization of DOM (conserves C, N, P, H2O, O2, Energy)
 *  4. Conservative spatial diffusion across all mobile pools
 */
export function stepSubstrateAbiotic(state: SubstrateState, dtDays = 1): void {
  const { width, height, diffGas, diffVapor, diffSoilWater, diffMinerals, evaporationRate, condensationRate, decompositionRate } =
    state.config;

  const subSteps = Math.max(1, Math.ceil(dtDays));
  const h = dtDays / subSteps;
  const windNorm = 0.6; // baseline regional wind factor (1.0 = brisk)

  for (let subStep = 0; subStep < subSteps; subStep++) {
    updateSolarForcing(state);

    for (let i = 0; i < state.size; i++) {
      const sky = state.skyLight[i]!;
      const temp = state.temperatureC[i]!;

      // 1. Conserved water cycle: evaporation driven by temperature, humidity deficit, and wind;
      //    condensation driven by cooling and atmospheric vapor.
      const warmth = Math.max(0.05, Math.min(1.5, (temp + 5) / 30));
      const relHumProxy = Math.min(0.95, state.h2oVapor[i]! / 6.0);
      const humDeficit = Math.max(0.05, 1.0 - relHumProxy);
      const baseEvapRate = evaporationRate * (0.25 + sky) * warmth * humDeficit * (0.6 + 0.8 * windNorm);
      // Standing water above soil field capacity (5.0 units/cell) evaporates faster under warm dry air
      const excessSoilH2o = Math.max(0, state.h2oSoil[i]! - 5.0);
      const excessEvap = excessSoilH2o * (1 - Math.exp(-0.04 * warmth * (0.5 + humDeficit) * h));
      const evap = Math.min(state.h2oSoil[i]!, state.h2oSoil[i]! * (1 - Math.exp(-baseEvapRate * h)) + excessEvap);

      const coolFactor = Math.max(0.1, Math.min(1.5, (35 - temp) / 25));
      const cond = Math.min(state.h2oVapor[i]!, state.h2oVapor[i]! * (1 - Math.exp(-condensationRate * coolFactor * h)));
      state.h2oSoil[i] = state.h2oSoil[i]! - evap + cond;
      state.h2oVapor[i] = state.h2oVapor[i]! + evap - cond;

      // 1b. Downhill surface runoff (follows elevation gradient if present; conserved cell-to-cell)
      if (state.elevation && state.h2oSoil[i]! > 5.0) {
        const x = i % width;
        const y = Math.floor(i / width);
        const myElev = state.elevation[i]!;
        let bestIdx = -1;
        let bestDrop = 0;
        const nbrs: [number, number][] = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
        for (const [nx, ny] of nbrs) {
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const ni = ny * width + nx;
          const drop = myElev - state.elevation[ni]!;
          if (drop > bestDrop) {
            bestDrop = drop;
            bestIdx = ni;
          }
        }
        if (bestIdx >= 0) {
          const runoff = (state.h2oSoil[i]! - 5.0) * (1 - Math.exp(-0.25 * Math.min(1, bestDrop * 4) * h));
          state.h2oSoil[i] = state.h2oSoil[i]! - runoff;
          state.h2oSoil[bestIdx] = state.h2oSoil[bestIdx]! + runoff;
        }
      }

      // 2. Aerobic decomposer mineralization (DOM + O2 -> CO2 + H2O + N + P + Heat)
      const moistureFactor = state.h2oSoil[i]! / (1.0 + state.h2oSoil[i]!);
      const kDecomp = decompositionRate * thermalFactor(temp) * moistureFactor * h;
      if (kDecomp > 0 && state.o2[i]! > 0) {
        const wantCarb = state.domCarb[i]! * kDecomp;
        const wantProt = state.domProt[i]! * kDecomp * 0.85;
        const wantLipid = state.domLipid[i]! * kDecomp * 0.6;
        const o2Demand =
          wantCarb * STOICHIOMETRY.O2_PER_CARB +
          wantProt * STOICHIOMETRY.O2_PER_PROT +
          wantLipid * STOICHIOMETRY.O2_PER_LIPID;

        if (o2Demand > 0) {
          const scale = Math.min(1, state.o2[i]! / o2Demand);
          const dCarb = wantCarb * scale;
          const dProt = wantProt * scale;
          const dLipid = wantLipid * scale;

          state.domCarb[i] = state.domCarb[i]! - dCarb;
          state.domProt[i] = state.domProt[i]! - dProt;
          state.domLipid[i] = state.domLipid[i]! - dLipid;

          const cRel =
            dCarb * STOICHIOMETRY.C_PER_CARB +
            dProt * STOICHIOMETRY.C_PER_PROT +
            dLipid * STOICHIOMETRY.C_PER_LIPID;
          const h2oRel =
            dCarb * STOICHIOMETRY.H2O_PER_CARB +
            dProt * STOICHIOMETRY.H2O_PER_PROT +
            dLipid * STOICHIOMETRY.H2O_PER_LIPID;
          const o2Used =
            dCarb * STOICHIOMETRY.O2_PER_CARB +
            dProt * STOICHIOMETRY.O2_PER_PROT +
            dLipid * STOICHIOMETRY.O2_PER_LIPID;
          const heatRel =
            dCarb * STOICHIOMETRY.E_PER_CARB +
            dProt * STOICHIOMETRY.E_PER_PROT +
            dLipid * STOICHIOMETRY.E_PER_LIPID;

          state.o2[i] = state.o2[i]! - o2Used;
          state.co2[i] = state.co2[i]! + cRel;
          state.h2oSoil[i] = state.h2oSoil[i]! + h2oRel;
          state.n[i] = state.n[i]! + dProt * STOICHIOMETRY.N_PER_PROT;
          state.p[i] = state.p[i]! + dProt * STOICHIOMETRY.P_PER_PROT;
          state.ledger.cumulativeHeatDissipated += heatRel;
        }
      }
    }

    // 3. Conservative spatial diffusion (scaled by h)
    diffuseConservative(state.co2, width, height, Math.min(0.24, diffGas * h));
    diffuseConservative(state.o2, width, height, Math.min(0.24, diffGas * h));
    diffuseConservative(state.h2oVapor, width, height, Math.min(0.24, diffVapor * h));
    diffuseConservative(state.h2oSoil, width, height, Math.min(0.24, diffSoilWater * h));
    diffuseConservative(state.n, width, height, Math.min(0.24, diffMinerals * h));
    diffuseConservative(state.p, width, height, Math.min(0.24, diffMinerals * h));

    state.tick += h;
  }
}

/**
 * Audits exact conservation of C, N, P, H2O, O2-redox, and total Energy ledger.
 */
export function auditSubstrateConservation(
  state: SubstrateState,
  extraBiomass?: ElementalTotals,
  tolerance = 1e-9,
): ConservationAudit {
  const now = computeSubstrateTotals(state, extraBiomass);
  const driftC = now.totalC - state.ledger.initialC;
  const driftN = now.totalN - state.ledger.initialN;
  const driftP = now.totalP - state.ledger.initialP;
  const driftH2o = now.totalH2o - state.ledger.initialH2o;
  const driftORedox = now.totalORedox - state.ledger.initialORedox;
  const expectedEnergy =
    state.ledger.initialEnergy + state.ledger.cumulativeSolarFixed - state.ledger.cumulativeHeatDissipated;
  const driftEnergy = now.storedChemicalEnergy - expectedEnergy;

  const maxAbsDrift = Math.max(
    Math.abs(driftC),
    Math.abs(driftN),
    Math.abs(driftP),
    Math.abs(driftH2o),
    Math.abs(driftORedox),
    Math.abs(driftEnergy),
  );

  return {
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


/** Elevation below which a cell is open sea (matches the lab's terrace SEA_LEVEL of 2 → < 0.25). */
export const SEA_ELEVATION = 0.25;
/** Soil water at/above this means a standing lake that terrestrial life cannot occupy. */
export const LAKE_WATER = 15.5;

/** Physical habitability rule shared by flora, fauna and humans: no walking or rooting on water. */
export function isLandCell(sub: SubstrateState, cellIdx: number): boolean {
  if (sub.elevation && sub.elevation[cellIdx]! < SEA_ELEVATION) return false;
  return sub.h2oSoil[cellIdx]! < LAKE_WATER;
}

/** Nearest land cell to `cellIdx` (BFS over the torus); returns `cellIdx` if none exists. */
export function nearestLandCell(sub: SubstrateState, cellIdx: number): number {
  if (isLandCell(sub, cellIdx)) return cellIdx;
  const { width, height } = sub.config;
  const seen = new Uint8Array(sub.size);
  let frontier = [cellIdx];
  seen[cellIdx] = 1;
  while (frontier.length) {
    const next: number[] = [];
    for (const c of frontier) {
      const x = c % width;
      const y = Math.floor(c / width);
      for (const n of [
        y * width + ((x + 1) % width),
        y * width + ((x - 1 + width) % width),
        ((y + 1) % height) * width + x,
        ((y - 1 + height) % height) * width + x,
      ]) {
        if (seen[n]) continue;
        seen[n] = 1;
        if (isLandCell(sub, n)) return n;
        next.push(n);
      }
    }
    frontier = next;
  }
  return cellIdx;
}
