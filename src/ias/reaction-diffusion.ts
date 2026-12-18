/**
 * Gray-Scott reaction-diffusion: two chemical species (U, V) diffusing
 * across a grid and reacting as U + 2V -> 3V, with V slowly decaying.
 * Iterated over real timesteps, this self-organizes into discrete,
 * recurring structures (spots, stripes, worm-like patterns) purely from
 * local interaction -- nothing about the final pattern is specified up
 * front. This is the actual simulation backing the IAS origin field,
 * replacing the earlier static-noise placeholder.
 *
 * Reference: Pearson, "Complex Patterns in a Simple System" (1993);
 * the standard formulation used throughout the reaction-diffusion
 * literature since.
 */

import type { RngStream } from "@core/rng";

export interface GrayScottParams {
  /** Rate U is replenished. */
  readonly feedRate: number;
  /** Rate V is removed. */
  readonly killRate: number;
  readonly diffusionU: number;
  readonly diffusionV: number;
}

export interface GrayScottState {
  readonly resolution: number;
  u: Float64Array;
  v: Float64Array;
}

/** Stamps one circular disturbance patch onto u/v in place: U drops to
 * 0.5 and V rises to 0.25 everywhere inside the radius. This is the one
 * and only place that shape is defined -- initial seeding
 * (createGrayScottState), asteroid impacts and dispersal events
 * (src/ias/index.ts) all call this rather than each re-implementing the
 * stamp, so "what a fresh disturbance patch looks like" can't quietly
 * drift between the three call sites. */
export function stampDisturbancePatch(
  state: GrayScottState,
  cx: number,
  cy: number,
  radius: number,
): void {
  const { resolution, u, v } = state;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const x = (((cx + dx) % resolution) + resolution) % resolution;
      const y = (((cy + dy) % resolution) + resolution) % resolution;
      const i = y * resolution + x;
      u[i] = 0.5;
      v[i] = 0.25;
    }
  }
}

/**
 * Starts U uniform at 1 and V at 0 (the system's stable "empty" state),
 * then seeds a handful of small random patches of disturbance -- Gray-
 * Scott needs an initial perturbation to kick off pattern formation; a
 * perfectly uniform field has no reason to ever change.
 */
export function createGrayScottState(
  resolution: number,
  rng: RngStream,
  /** EXPERIMENTAL, default undefined (unchanged behavior): confines
   * patch centers to `[min, max)` on the x-axis instead of the whole
   * grid. This is what multi-origin zones (generateOriginField's
   * `originZones` option) are built from -- see that option's comment
   * for why confining initial placement, not anything about the
   * ongoing physics, is the right lever for giving two regions
   * independent starts. Omitted, this calls `rng.nextInt` with the
   * exact same bounds as before, so every existing call site is
   * byte-for-byte unaffected. */
  xRange?: { readonly min: number; readonly max: number },
): GrayScottState {
  const size = resolution * resolution;
  const u = new Float64Array(size).fill(1);
  const v = new Float64Array(size).fill(0);

  const state: GrayScottState = { resolution, u, v };
  const patchCount = 6 + rng.nextInt(0, 6);
  for (let p = 0; p < patchCount; p++) {
    const cx = xRange ? xRange.min + rng.nextInt(0, xRange.max - xRange.min - 1) : rng.nextInt(0, resolution - 1);
    const cy = rng.nextInt(0, resolution - 1);
    const radius = 2 + rng.nextInt(0, 2);
    stampDisturbancePatch(state, cx, cy, radius);
  }

  return state;
}

function laplacian(
  field: Float64Array,
  resolution: number,
  x: number,
  y: number,
): number {
  const left = field[y * resolution + (((x - 1) % resolution) + resolution) % resolution] ?? 0;
  const right = field[y * resolution + ((x + 1) % resolution)] ?? 0;
  const up = field[(((y - 1) % resolution) + resolution) % resolution * resolution + x] ?? 0;
  const down = field[((y + 1) % resolution) * resolution + x] ?? 0;
  const center = field[y * resolution + x] ?? 0;
  return left + right + up + down - 4 * center;
}

export interface StepOptions {
  readonly dt?: number;
  /**
   * An external field that locally perturbs this system's feed rate --
   * the coupling mechanism between two otherwise-independent reaction-
   * diffusion systems. This is what makes "friction" between channels a
   * real effect of the dynamics rather than something computed after
   * the fact: system B's patterns actually form differently wherever
   * system A's concentration is high.
   */
  readonly feedModulation?: Float64Array;
  /**
   * Alternative interference channel: perturbs kill rate (how fast V
   * decays) instead of feed rate (how fast U replenishes). Structurally
   * different from feedModulation -- feed interference changes how
   * eagerly new structure grows, kill interference changes how fast
   * existing structure is torn down. Mutually exclusive with
   * feedModulation in practice (apply one per call).
   */
  readonly killModulation?: Float64Array;
  /**
   * Alternative interference channel: perturbs V's own diffusion rate
   * multiplicatively instead of perturbing either reaction term. This
   * changes pattern *wavelength/coherence length* rather than the
   * growth/decay balance -- a third structurally distinct kind of
   * interference. Clamped so diffusion never goes negative.
   */
  readonly diffusionModulation?: Float64Array;
  readonly couplingStrength?: number;
}

/** Advances the system by one timestep, in place. */
export function step(
  state: GrayScottState,
  params: GrayScottParams,
  options: StepOptions = {},
): void {
  const { resolution, u, v } = state;
  const dt = options.dt ?? 1;
  const size = resolution * resolution;
  const nextU = new Float64Array(size);
  const nextV = new Float64Array(size);
  const coupling = options.couplingStrength ?? 0;
  const feedModulationField = options.feedModulation;
  const killModulationField = options.killModulation;
  const diffusionModulationField = options.diffusionModulation;

  for (let y = 0; y < resolution; y++) {
    for (let x = 0; x < resolution; x++) {
      const i = y * resolution + x;
      const uVal = u[i] ?? 0;
      const vVal = v[i] ?? 0;
      const lapU = laplacian(u, resolution, x, y);
      const lapV = laplacian(v, resolution, x, y);
      const reaction = uVal * vVal * vVal;

      const feedMod = feedModulationField ? (feedModulationField[i] ?? 0) * coupling : 0;
      const f = params.feedRate + feedMod;

      const killMod = killModulationField ? (killModulationField[i] ?? 0) * coupling : 0;
      const k = params.killRate + killMod;

      const diffusionMod = diffusionModulationField ? (diffusionModulationField[i] ?? 0) * coupling : 0;
      // Multiplicative and clamped: additive could drive diffusion
      // negative, which has no physical meaning and blows up the
      // simulation.
      const dV = Math.max(0, params.diffusionV * (1 + diffusionMod));

      nextU[i] = uVal + dt * (params.diffusionU * lapU - reaction + f * (1 - uVal));
      nextV[i] = vVal + dt * (dV * lapV + reaction - (f + k) * vVal);
    }
  }

  state.u = clamp01(nextU);
  state.v = clamp01(nextV);
}

function clamp01(field: Float64Array): Float64Array {
  for (let i = 0; i < field.length; i++) {
    const value = field[i] ?? 0;
    field[i] = value < 0 ? 0 : value > 1 ? 1 : value;
  }
  return field;
}
