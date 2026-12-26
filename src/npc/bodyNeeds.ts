/**
 * PROVENANCE: verbatim-logic port, same source as `bodyThermal.ts`
 * (see its header) -- `body-needs.ts`, `exegesis-unified`, branch
 * `drive-web-w1`, commit `79f35e4`. Depends only on `bodyThermal.ts`
 * (also ported). Same honest notes as `bodyThermal.ts`'s header apply
 * here too: NOT built on `@ecology/driveWeb.ts`'s engine (its own
 * `dominantDrive` is a hand-written weighted-max, not
 * `evaluateDriveWeb`); mutates its state objects in place, unlike the
 * rest of this project; not wired into `Npc`/`Knot` in this increment.
 *
 * Original header follows, unchanged:
 *
 * Whole-Body Needs, Slow Hormones & Drive Priorities (§12 Step 2).
 *
 * Explicit physical units (NOT raw litres or raw kcal):
 *   - `thermal.water` (0..100): dehydration-margin reserve ≈ 8.0 L
 *     (1 unit ≈ 0.08 L = 80 mL; ~10–12% body-mass loss fatal in ~3–4 days).
 *     Basal loss 1.15 units/hr = 27.6 units/day ≈ 2.2 L/day at rest
 *     [IOM/NASEM DRIs; Sawka et al. 2005: 2.5–3.0 L/day resting adult total water].
 *     `hydrateBody(state, 35)` ≈ 2.8 L drink.
 *   - `fatReserve` (0..100): stored metabolic energy reserve ≈ 140,000 kcal
 *     (1 unit ≈ 1,400 kcal; basal drawdown 0.155 units/hr = 3.72/day → ~27 days resting).
 *   - `feedBody(state, 1.0)`: 1.0 full daily ration ≈ 2,000 kcal adult basal intake.
 *     (`feedBody(state, 0.7)` ≈ 1,400 kcal meal.)
 *
 * Extends the 20-region thermal body (`body-thermal.ts`) with:
 *   - Hunger: fast blood-sugar dip + slow fat reserve (strong urge < 24h, survives weeks).
 *   - Thirst: linked to `thermal.water` (urgent < 24h, fatal ~72–96h, faster in heat).
 *   - Fatigue: sleep pressure builds over ~16 waking hours, clears during ~8h sleep.
 *   - Slow hormones: cortisol (stress), oxytocin (bonding), sexHormone (0 in children,
 *     suppressed sharply by cold/hunger/thirst/danger).
 *
 * Every drive turns BOTH up on deficit and cleanly DOWN when relieved.
 * Strictly deterministic; zero Math.random.
 */

import {
  createThermalBody,
  stepThermalBody,
  type ThermalBodyState,
  type ThermalEnvironment,
} from "./bodyThermal";

export type LifeStage = "infant" | "child" | "adult" | "elder";
export type DriveName =
  | "pain"
  | "cold"
  | "heat"
  | "thirst"
  | "hunger"
  | "fatigue"
  | "sex"
  | "none";

export interface BodyNeedsConfig {
  readonly ageYears?: number;
  readonly coldSensitivityGene?: number;
  readonly baselineSexDriveGene?: number; // 0.3..1.0 for adults
}

export interface BodyNeedsState {
  readonly thermal: ThermalBodyState;
  ageYears: number;
  lifeStage: LifeStage;
  readonly baselineSexDriveGene: number;
  /** Fast energy signal (0..1); dips within hours of missing a meal. */
  bloodSugar: number;
  /** Slow starvation buffer (0..100); lasts weeks without food. */
  fatReserve: number;
  /** Adenosine-like sleep pressure (0..1); builds over ~16h awake, clears over ~8h sleep. */
  sleepPressure: number;
  /** Stress hormone (0..1); rises with cold, hunger, thirst, pain, or danger. */
  cortisol: number;
  /** Bonding hormone (0..1). */
  oxytocin: number;
  /** Active reproductive hormone level (0 in infant/child). */
  sexHormone: number;
  /** Physical strength multiplier (1.0 healthy; declines with starvation/dehydration/fatigue). */
  strength: number;
  /** Derived drive urgencies (0..1). */
  thirstUrgency: number;
  hungerUrgency: number;
  fatigueUrgency: number;
  sexUrgency: number;
  alive: boolean;
  causeOfDeath: "none" | "hypothermia" | "hyperthermia" | "dehydration" | "starvation";
}

export interface NeedsEnvironment extends ThermalEnvironment {
  readonly sleeping?: boolean;
  /** Perceived acute danger (0..1, e.g. predator nearby). */
  readonly threat?: number;
  /** Safe social proximity (0..1). */
  readonly companionship?: number;
}

export function lifeStageOfAge(ageYears: number): LifeStage {
  if (ageYears < 2) return "infant";
  if (ageYears < 13) return "child";
  if (ageYears < 55) return "adult";
  return "elder";
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function createBodyNeeds(cfg: BodyNeedsConfig = {}): BodyNeedsState {
  const ageYears = cfg.ageYears ?? 24;
  const lifeStage = lifeStageOfAge(ageYears);
  const thermal = createThermalBody(cfg.coldSensitivityGene ?? 1.0);
  const baselineSexDriveGene = cfg.baselineSexDriveGene ?? 0.7;
  return {
    thermal,
    ageYears,
    lifeStage,
    baselineSexDriveGene,
    bloodSugar: 0.85,
    fatReserve: 100,
    sleepPressure: 0.05,
    cortisol: 0.1,
    oxytocin: 0.35,
    sexHormone: lifeStage === "adult" ? baselineSexDriveGene : lifeStage === "elder" ? baselineSexDriveGene * 0.35 : 0,
    strength: 1.0,
    thirstUrgency: 0,
    hungerUrgency: 0,
    fatigueUrgency: 0,
    sexUrgency: 0,
    alive: true,
    causeOfDeath: "none",
  };
}

/** Relieves hunger: raises bloodSugar and tops up fatReserve (conserved caller supplies food). */
export function feedBody(state: BodyNeedsState, kcalFraction: number): void {
  if (!state.alive || kcalFraction <= 0) return;
  state.bloodSugar = clamp01(state.bloodSugar + kcalFraction * 0.9);
  state.fatReserve = Math.min(100, state.fatReserve + kcalFraction * 18);
  state.thermal.energy = Math.min(100, state.thermal.energy + kcalFraction * 45);
  recomputeUrgencies(state, 0);
}

/** Relieves thirst: restores body water and immediately lowers thirstUrgency. */
export function hydrateBody(state: BodyNeedsState, amount: number): void {
  if (!state.alive || amount <= 0) return;
  state.thermal.water = Math.min(100, state.thermal.water + amount);
  recomputeUrgencies(state, 0);
}

function recomputeUrgencies(state: BodyNeedsState, threat: number): void {
  // Thirst: urgent (< 24h ≈ water < 72), critical (< 30)
  state.thirstUrgency = clamp01((100 - state.thermal.water) / 60);
  // Hunger: driven by fast blood sugar dip + slow fat reserve depletion
  const sugarGap = clamp01((0.85 - state.bloodSugar) / 0.7);
  const fatGap = clamp01((100 - state.fatReserve) / 85);
  state.hungerUrgency = clamp01(sugarGap * 0.65 + fatGap * 0.45);
  // Fatigue: builds over ~16h waking to > 0.75
  state.fatigueUrgency = clamp01((state.sleepPressure - 0.1) / 0.8);

  // Sex drive: ONLY in post-pubertal adults/elders, and strongly suppressed by acute survival stress
  state.lifeStage = lifeStageOfAge(state.ageYears);
  if (state.lifeStage === "infant" || state.lifeStage === "child") {
    state.sexHormone = 0;
    state.sexUrgency = 0;
  } else {
    const ageMult = state.lifeStage === "adult" ? 1.0 : 0.35;
    const survivalLoad = Math.max(
      state.thermal.coldUrgency,
      state.thermal.heatUrgency,
      state.thermal.painUrgency,
      state.thirstUrgency,
      state.hungerUrgency * 0.9,
      threat,
      state.cortisol * 0.9,
    );
    const suppression = clamp01(1 - survivalLoad * 1.45);
    state.sexHormone = state.baselineSexDriveGene * ageMult;
    state.sexUrgency = clamp01(state.sexHormone * suppression * 0.62);
  }

  // Strength falls smoothly with starvation, dehydration, and severe fatigue
  const waterOk = clamp01(state.thermal.water / 70);
  const fatOk = clamp01(state.fatReserve / 80);
  const restOk = 1 - state.fatigueUrgency * 0.3;
  state.strength = Math.max(0.1, Math.min(1, waterOk * 0.45 + fatOk * 0.35 + restOk * 0.2));
}

/**
 * Advances full body physiology by `dtHours` (default 1.0 game-hour).
 * No learning runs here — this is the pure physiological substrate.
 */
export function stepBodyNeeds(
  state: BodyNeedsState,
  env: NeedsEnvironment,
  dtHours = 1.0,
): void {
  if (!state.alive) return;
  const sleeping = env.sleeping ?? false;
  const threat = env.threat ?? 0;
  const companionship = env.companionship ?? 0;

  // 1. Thermal body (shivering + sweating already update thermal.energy and thermal.water)
  stepThermalBody(state.thermal, env, dtHours);
  if (!state.thermal.alive) {
    state.alive = false;
    state.causeOfDeath = state.thermal.coreTempC <= 28.0 ? "hypothermia" : "hyperthermia";
    return;
  }

  // 2. Water loss (basal ~1.12/hr -> fatal in ~89h ≈ 3.7 days; sweating in heat speeds it up sharply!)
  const basalWaterLoss = (sleeping ? 0.9 : 1.15) * dtHours;
  state.thermal.water = Math.max(0, state.thermal.water - basalWaterLoss);
  if (state.thermal.water <= 0.1) {
    state.alive = false;
    state.causeOfDeath = "dehydration";
    return;
  }

  // 3. Hunger & energy: fast blood sugar drop + slow fat reserve drawdown (~0.15/hr -> ~28 days)
  const activityMult = sleeping ? 0.7 : 1.0 + state.thermal.shiverRate * 0.8;
  state.bloodSugar = Math.max(0.05, state.bloodSugar - 0.045 * activityMult * dtHours);
  state.fatReserve = Math.max(0, state.fatReserve - 0.155 * activityMult * dtHours);
  if (state.bloodSugar < 0.3 && state.fatReserve > 0) {
    // Slow lipolysis stabilizes blood sugar slightly while depleting fat
    state.bloodSugar = Math.min(0.45, state.bloodSugar + 0.02 * dtHours);
  }
  state.thermal.energy = Math.max(0, state.thermal.energy - 0.12 * activityMult * dtHours);
  if (state.fatReserve <= 0.1) {
    state.alive = false;
    state.causeOfDeath = "starvation";
    return;
  }

  // 4. Sleep pressure (~16h awake: 0.05 -> ~0.85; ~8h sleep: 0.85 -> ~0.05)
  if (sleeping) {
    state.sleepPressure = Math.max(0.02, state.sleepPressure - 0.105 * dtHours);
  } else {
    state.sleepPressure = Math.min(1.0, state.sleepPressure + 0.05 * dtHours);
  }

  // 5. Slow hormones: cortisol (stress) & oxytocin (bonding)
  const targetCortisol = clamp01(
    Math.max(
      threat,
      state.thermal.coldUrgency * 0.85,
      state.thermal.heatUrgency * 0.85,
      state.thermal.painUrgency,
      state.thirstUrgency * 0.7,
      state.hungerUrgency * 0.55,
    ),
  );
  state.cortisol = state.cortisol + (targetCortisol - state.cortisol) * Math.min(1, 0.25 * dtHours);
  const targetOxy = clamp01(companionship * (1 - threat * 0.7));
  state.oxytocin = state.oxytocin + (targetOxy - state.oxytocin) * Math.min(1, 0.15 * dtHours);

  recomputeUrgencies(state, threat);
}

/**
 * Computes the single highest-priority active drive.
 * Acute survival dangers (pain, severe cold/heat, thirst) naturally outrank hunger,
 * which outranks fatigue, which outranks sex drive.
 */
export function dominantDrive(state: BodyNeedsState): DriveName {
  if (!state.alive) return "none";
  const scored: Array<[DriveName, number]> = [
    ["pain", state.thermal.painUrgency * 1.25],
    ["thirst", state.thirstUrgency * 1.15],
    ["cold", state.thermal.coldUrgency * 1.15],
    ["heat", state.thermal.heatUrgency * 1.15],
    ["hunger", state.hungerUrgency * 0.9],
    ["fatigue", state.fatigueUrgency * 0.75],
    ["sex", state.sexUrgency * 0.55],
  ];
  let best: DriveName = "none";
  let bestVal = 0.15;
  for (const [name, val] of scored) {
    if (val > bestVal) {
      bestVal = val;
      best = name;
    }
  }
  return best;
}
