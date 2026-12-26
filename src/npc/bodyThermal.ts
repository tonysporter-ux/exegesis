/**
 * PROVENANCE: verbatim-logic port from the same separate workspace as
 * `@ecology/driveWeb.ts`/`@npc/rogersParadox.ts` (see their headers) --
 * `body-thermal.ts`, `exegesis-unified`, branch `drive-web-w1`, commit
 * `79f35e4`. Zero imports, self-contained. Ported at Tony's request
 * ("Lets keep going") as the next scoped increment after
 * `rogersParadox.ts`.
 *
 * HONEST NOTES, read before assuming this connects to anything else
 * already ported:
 *
 *  - This does NOT use `@ecology/driveWeb.ts`'s coupled drive-web
 *    engine. Its own `coldUrgency`/`heatUrgency`/`painUrgency` are
 *    computed by hand-written formulas specific to thermal physiology,
 *    not `evaluateDriveWeb`. Exactly the same situation already
 *    documented in `rogersParadox.ts`'s header: shared vocabulary
 *    ("urgency", "drive"), unconnected code. The source workspace
 *    simply has more than one way of computing an urgency number; this
 *    project should not assume they compose just because the English
 *    words match.
 *
 *  - This module MUTATES its state objects in place
 *    (`stepThermalBody(body, env, dt)` writes directly into `body`
 *    and returns nothing) -- unlike every other module in this
 *    project, which is strictly immutable (`{ ...npc, knot: ... }`
 *    everywhere, nothing mutated in place). This is reproduced
 *    unchanged because rewriting its internals to an immutable style
 *    risks subtly altering real, cited physiology math that this
 *    project did not derive and should not casually edit. Converting
 *    it to this project's convention -- or, more likely, wrapping it
 *    at a call-site boundary so its mutation stays contained -- is
 *    real future work if/when this is ever wired to an `Npc`, not
 *    attempted here.
 *
 *  - Not wired into `Npc`/`Knot` at all in this increment -- same
 *    "standalone lab module" status as `rogersParadox.ts`,
 *    `odeTarget.ts`, `individualModel.ts`.
 *
 * Original header follows, unchanged:
 *
 * 20-Region Thermal Body Map & Corrected Homeostatic Heat Regulation (§12).
 *
 * Models what the *nerves report* (compressed sensory map), not individual endings:
 *   - 20 anatomical regions with surface-area weight, separate cold/warm sensor
 *     densities, and vasoconstriction sensitivity (hands/feet/face/lips cool & report first).
 *   - Homeostatic 37.0 °C set-point: shivering below 36.4 °C (burns energy), sweating
 *     above 37.1 °C (cools core, raises water loss).
 *   - Inherited thermal sensitivity gene (mixed from parents + mutation later).
 *   - Both fine (20-region watched band) and coarse (distant summary) update paths.
 *
 * Strictly deterministic; zero Math.random.
 */

export type BodyRegionId =
  | "head"
  | "face"
  | "lips"
  | "neck"
  | "chest"
  | "back"
  | "abdomen"
  | "groin"
  | "l_upper_arm"
  | "r_upper_arm"
  | "l_forearm"
  | "r_forearm"
  | "l_hand"
  | "r_hand"
  | "l_thigh"
  | "r_thigh"
  | "l_calf"
  | "r_calf"
  | "l_foot"
  | "r_foot";

export interface BodyRegionDef {
  readonly id: BodyRegionId;
  /** Fraction of total body surface area (sums to 1.0). */
  readonly areaShare: number;
  /** Cold-receptor sensitivity weight (lips/face/hands high, back/thigh lower). */
  readonly coldSens: number;
  /** Warm-receptor sensitivity weight. */
  readonly warmSens: number;
  /** 1 = extremity (vasoconstricts strongly in cold), 0 = core. */
  readonly extremity: number;
}

export const BODY_REGIONS: readonly BodyRegionDef[] = [
  { id: "head", areaShare: 0.06, coldSens: 0.9, warmSens: 0.7, extremity: 0.15 },
  { id: "face", areaShare: 0.03, coldSens: 1.8, warmSens: 1.5, extremity: 0.2 },
  { id: "lips", areaShare: 0.01, coldSens: 2.6, warmSens: 2.2, extremity: 0.3 },
  { id: "neck", areaShare: 0.02, coldSens: 1.3, warmSens: 1.1, extremity: 0.1 },
  { id: "chest", areaShare: 0.11, coldSens: 0.95, warmSens: 0.9, extremity: 0.0 },
  { id: "back", areaShare: 0.12, coldSens: 0.65, warmSens: 0.6, extremity: 0.0 },
  { id: "abdomen", areaShare: 0.1, coldSens: 0.85, warmSens: 0.85, extremity: 0.0 },
  { id: "groin", areaShare: 0.03, coldSens: 1.1, warmSens: 1.0, extremity: 0.0 },
  { id: "l_upper_arm", areaShare: 0.04, coldSens: 0.75, warmSens: 0.7, extremity: 0.35 },
  { id: "r_upper_arm", areaShare: 0.04, coldSens: 0.75, warmSens: 0.7, extremity: 0.35 },
  { id: "l_forearm", areaShare: 0.035, coldSens: 0.95, warmSens: 0.8, extremity: 0.65 },
  { id: "r_forearm", areaShare: 0.035, coldSens: 0.95, warmSens: 0.8, extremity: 0.65 },
  { id: "l_hand", areaShare: 0.025, coldSens: 2.1, warmSens: 1.6, extremity: 1.0 },
  { id: "r_hand", areaShare: 0.025, coldSens: 2.1, warmSens: 1.6, extremity: 1.0 },
  { id: "l_thigh", areaShare: 0.09, coldSens: 0.6, warmSens: 0.6, extremity: 0.3 },
  { id: "r_thigh", areaShare: 0.09, coldSens: 0.6, warmSens: 0.6, extremity: 0.3 },
  { id: "l_calf", areaShare: 0.05, coldSens: 0.85, warmSens: 0.75, extremity: 0.65 },
  { id: "r_calf", areaShare: 0.05, coldSens: 0.85, warmSens: 0.75, extremity: 0.65 },
  { id: "l_foot", areaShare: 0.02, coldSens: 2.0, warmSens: 1.4, extremity: 1.0 },
  { id: "r_foot", areaShare: 0.02, coldSens: 2.0, warmSens: 1.4, extremity: 1.0 },
];

export interface RegionReading {
  skinTempC: number;
  coldSignal: number; // 0..1
  warmSignal: number; // 0..1
  painSignal: number; // 0..1 (freeze < 12°C or burn > 44°C)
}

export interface ThermalBodyState {
  coreTempC: number; // homeostatic set-point = 37.0 °C
  energy: number; // 0..100
  water: number; // 0..100
  shiverRate: number; // 0..1
  sweatRate: number; // 0..1
  alive: boolean;
  /** Clinical hypothermia impairment flag (true when coreTempC < 35.0 °C). */
  impaired: boolean;
  /** Inherited multiplier for thermal receptor sensitivity (default 1.0). */
  readonly coldSensitivityGene: number;
  /** Per-region sensory readings (20 regions). */
  readonly regions: Record<BodyRegionId, RegionReading>;
  /** Compressed drive urgencies reported to cognition (0..1). */
  coldUrgency: number;
  heatUrgency: number;
  painUrgency: number;
  /** Region reporting the strongest cold pain right now (for unscripted attention). */
  coldestRegion: BodyRegionId;
}

export interface ThermalEnvironment {
  readonly airTempC: number;
  readonly windSpeed: number; // 0..1
  readonly wetness: number; // 0..1 skin wetness
  readonly insulation: number; // 0..1 total clothing/cover insulation (1.0 ≈ 3.5 clo fur)
  readonly radiantHeatC?: number; // sun/fire warmth offset (0 default)
}

/**
 * Sourced physiological constants:
 * - Static boundary air layer I_a ≈ 0.7 clo (0.109 m²·K/W, ISO 9920 / pythermalcomfort).
 * - Full fur cloak/robe ≈ 3.5 clo (≈ 0.54 m²·K/W; 1 clo = 0.155 m²·K/W, ASHRAE 55).
 * - Peak shivering thermogenesis ≈ 5× resting metabolic rate (RMR) as T_core → 35 °C,
 *   inhibited below ~31 °C (Eyolfson et al. 2001; PMC5605160).
 */
const BOUNDARY_AIR_CLO = 0.7;
const MAX_GARMENT_CLO = 3.0;
const BASAL_HEAT = 0.155; // 1× RMR (°C-equiv/hr)
const MAX_SHIVER_HEAT = BASAL_HEAT * 4.0; // +4× RMR → 5× RMR total peak
const SHIVER_ENERGY_PER_HR = 11.5; // ~8.7 h at peak 5× RMR, ~16 h at 10 °C still naked

function thermalInsulationFactor(insulation: number, wetness: number): number {
  const dryClo = Math.max(0, insulation) * MAX_GARMENT_CLO;
  // Wet fibres lose loft and conduct heat faster (up to ~55% loss when soaked)
  const effClo = dryClo * (1 - Math.max(0, Math.min(1, wetness)) * 0.55);
  return BOUNDARY_AIR_CLO / (BOUNDARY_AIR_CLO + effClo);
}

function computeShiverRate(coreTempC: number, energy: number): number {
  if (coreTempC >= 36.6 || energy <= 2) return 0;
  // Ramps steeply to peak (~1.0) at 35.0 °C (PMC5605160)
  const ramp = Math.max(0, Math.min(1, (36.6 - coreTempC) / 1.6));
  // Inhibited below ~32.5 °C, shuts off at ~30.5 °C (clinical severe hypothermia ~31 °C)
  const coldInhib =
    coreTempC >= 32.5 ? 1 : coreTempC <= 30.5 ? 0 : (coreTempC - 30.5) / 2.0;
  return ramp * coldInhib;
}

export function createThermalBody(coldSensitivityGene = 1.0): ThermalBodyState {
  const regions = {} as Record<BodyRegionId, RegionReading>;
  for (const r of BODY_REGIONS) {
    regions[r.id] = { skinTempC: 33.0, coldSignal: 0, warmSignal: 0, painSignal: 0 };
  }
  return {
    coreTempC: 37.0,
    energy: 100,
    water: 100,
    shiverRate: 0,
    sweatRate: 0,
    alive: true,
    impaired: false,
    coldSensitivityGene,
    regions,
    coldUrgency: 0,
    heatUrgency: 0,
    painUrgency: 0,
    coldestRegion: "l_hand",
  };
}

/**
 * Advances the 20-region thermal body by `dtHours` (default 1.0 game-hour).
 * Homeostatic 37.0 °C regulation: shivering ramps 36.6→35.0 °C up to 5× RMR total
 * (turns OFF cleanly once rewarmed >= 36.6 °C, inhibited < ~31 °C);
 * sweating turns on > 37.1 °C and dissipates heat at a water cost.
 */
export function stepThermalBody(
  body: ThermalBodyState,
  env: ThermalEnvironment,
  dtHours = 1.0,
): void {
  if (!body.alive) return;
  const effAir = env.airTempC + (env.radiantHeatC ?? 0);
  const cloFactor = thermalInsulationFactor(env.insulation, env.wetness);
  const envFactor = (1 + env.windSpeed * 0.9 + env.wetness * 2.4) * cloFactor;
  // Vasoconstriction ramps up as core drops below 37.0 °C, sparing core at the cost of extremities
  const constrict = Math.max(0, Math.min(1, (37.0 - body.coreTempC) / 2.2));

  // Core heat balance (1× RMR basal = 0.155 °C-equiv/hr, balances still dry air at ~26 °C)
  const coldDrive = Math.max(0, 33.0 - effAir);
  const heatGainEnv = Math.max(0, effAir - 33.0) * 0.095 * (1 - env.insulation * 0.25);
  const rawLoss = 0.022 * coldDrive * envFactor;
  const coreShield = 1 - constrict * 0.14;
  const coreLoss = rawLoss * coreShield;

  // Shivering thermogenesis (up to +4× RMR → 5× RMR total; inhibited below ~31 °C)
  body.shiverRate = computeShiverRate(body.coreTempC, body.energy);
  const shiverHeat = body.shiverRate * MAX_SHIVER_HEAT;
  const nstEnergyCost = constrict * 0.35; // mild non-shivering cold-defense cost below 37.0 °C
  body.energy = Math.max(0, body.energy - (body.shiverRate * SHIVER_ENERGY_PER_HR + nstEnergyCost) * dtHours);

  // Sweating evaporative cooling (turns ON > 37.1 °C, costs water)
  if (body.coreTempC > 37.1 && body.water > 1) {
    body.sweatRate = Math.max(0, Math.min(1, (body.coreTempC - 37.1) / 1.5));
  } else {
    body.sweatRate = 0;
  }
  const sweatCool = body.sweatRate * 1.15 * (1 - env.wetness * 0.25);
  body.water = Math.max(0, body.water - body.sweatRate * 1.4 * dtHours);

  const dCore = (BASAL_HEAT + shiverHeat + heatGainEnv - coreLoss - sweatCool) * dtHours;
  body.coreTempC = Math.max(24.0, Math.min(43.0, body.coreTempC + dCore));
  body.impaired = body.coreTempC < 35.0;

  if (body.coreTempC <= 28.0 || body.coreTempC >= 42.2) {
    body.alive = false;
  }

  // Update 20-region skin temperatures & receptor signals
  let wCold = 0;
  let wWarm = 0;
  let maxPain = 0;
  let worstColdScore = -1;
  let coldest: BodyRegionId = "l_hand";

  for (const r of BODY_REGIONS) {
    const reg = body.regions[r.id];
    // Extremities drop perfusion sharply under vasoconstriction -> cool much faster
    const perfusion = 0.85 - constrict * 0.6 * r.extremity;
    const eqSkin =
      body.coreTempC * perfusion + effAir * (1 - perfusion) - env.wetness * 2.2 - env.windSpeed * 1.2 * (1 - env.insulation * 0.7);
    const blend = Math.min(1, 0.35 * dtHours * (1 + r.extremity * 0.6));
    reg.skinTempC = reg.skinTempC + (eqSkin - reg.skinTempC) * blend;

    const coldRaw = Math.max(0, Math.min(1, (31.0 - reg.skinTempC) / 18.0));
    const warmRaw = Math.max(0, Math.min(1, (reg.skinTempC - 34.0) / 12.0));
    reg.coldSignal = Math.max(0, Math.min(1, coldRaw * r.coldSens * body.coldSensitivityGene));
    reg.warmSignal = Math.max(0, Math.min(1, warmRaw * r.warmSens));

    const freezePain = reg.skinTempC < 12 ? Math.min(1, (12 - reg.skinTempC) / 12) : 0;
    const burnPain = reg.skinTempC > 44 ? Math.min(1, (reg.skinTempC - 44) / 10) : 0;
    reg.painSignal = Math.max(freezePain, burnPain);

    wCold += reg.coldSignal * r.areaShare;
    wWarm += reg.warmSignal * r.areaShare;
    if (reg.painSignal > maxPain) maxPain = reg.painSignal;
    if (reg.coldSignal > worstColdScore) {
      worstColdScore = reg.coldSignal;
      coldest = r.id;
    }
  }

  const coreColdUrg = Math.max(0, Math.min(1, (36.8 - body.coreTempC) / 4.0));
  const coreHeatUrg = Math.max(0, Math.min(1, (body.coreTempC - 37.3) / 3.5));
  body.coldUrgency = Math.min(1, coreColdUrg * 0.65 + Math.min(1, wCold) * 0.75);
  body.heatUrgency = Math.min(1, coreHeatUrg * 0.65 + Math.min(1, wWarm) * 0.75);
  body.painUrgency = maxPain;
  body.coldestRegion = coldest;
}

/** Fast coarse summary step for distant NPCs outside the watched band. */
export function stepThermalCoarse(
  body: ThermalBodyState,
  env: ThermalEnvironment,
  dtHours = 1.0,
): void {
  if (!body.alive) return;
  const effAir = env.airTempC + (env.radiantHeatC ?? 0);
  const cloFactor = thermalInsulationFactor(env.insulation, env.wetness);
  const envFactor = (1 + env.windSpeed * 0.9 + env.wetness * 2.4) * cloFactor;
  const constrict = Math.max(0, Math.min(1, (37.0 - body.coreTempC) / 2.2));
  const coreLoss = 0.022 * Math.max(0, 33.0 - effAir) * envFactor * (1 - constrict * 0.14);
  const heatGainEnv = Math.max(0, effAir - 33.0) * 0.095 * (1 - env.insulation * 0.25);

  body.shiverRate = computeShiverRate(body.coreTempC, body.energy);
  body.sweatRate = body.coreTempC > 37.1 && body.water > 1 ? Math.min(1, (body.coreTempC - 37.1) / 1.5) : 0;
  body.energy = Math.max(0, body.energy - (body.shiverRate * SHIVER_ENERGY_PER_HR + constrict * 0.35) * dtHours);
  body.water = Math.max(0, body.water - body.sweatRate * 1.4 * dtHours);

  const dCore = (BASAL_HEAT + body.shiverRate * MAX_SHIVER_HEAT + heatGainEnv - coreLoss - body.sweatRate * 1.15 * (1 - env.wetness * 0.25)) * dtHours;
  body.coreTempC = Math.max(24.0, Math.min(43.0, body.coreTempC + dCore));
  body.impaired = body.coreTempC < 35.0;
  if (body.coreTempC <= 28.0 || body.coreTempC >= 42.2) body.alive = false;
  body.coldUrgency = Math.max(0, Math.min(1, (36.8 - body.coreTempC) / 4.0));
  body.heatUrgency = Math.max(0, Math.min(1, (body.coreTempC - 37.3) / 3.5));
}
