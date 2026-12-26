/**
 * General Coupled Homeostatic Drive-Web Engine.
 *
 * PROVENANCE: this file is a verbatim-logic port of `drives.ts` from a
 * separate, independently-developed workspace (a private monorepo,
 * `exegesis-unified`, branch `drive-web-w1`, commit `79f35e4`, dated
 * 2026-12-26) that shares this project's `@core` RNG/type foundation
 * but is not otherwise part of this repository's git history. It is
 * reproduced here with zero logic changes (only this provenance note
 * added) because it is self-contained -- zero imports, pure functions
 * -- and directly useful to this project's own NPC-drive modeling
 * (see `src/world/npcLoop.ts`'s header for the belief/action machinery
 * it would plug into). Brought in at Tony's explicit request after an
 * integration-assessment pass; this is the FIRST, narrowly-scoped
 * increment of that larger "drive-web" system (which also has
 * plant/animal/humanoid-level consumers of this engine in the source
 * workspace) -- not an attempt to port that whole system at once.
 *
 * Shared mathematical core for Plants, Animals, and Humanoid NPCs in
 * the source workspace's phased design. Each drive monitors a
 * normalized homeostatic margin `m in [0, 1]` (0 = lethal deficit, 1 =
 * full surplus), computes a nonlinear urgency curve so acute deficits
 * automatically override lower-urgency needs without hardcoded
 * priority tiers, and propagates cross-drive amplification/inhibition
 * through a coupling matrix `C_ij`.
 *
 * Strictly deterministic: pure functions, zero Math.random, zero
 * probability rolls -- consistent with this project's own
 * determinism discipline (no layer decides outcomes by sampling a
 * distribution; behavior is the result of stepping explicit dynamics
 * from a seed).
 */

export type DriveRegime = "acute" | "surplus";

export interface DriveAxisSpec<TId extends string = string> {
  readonly id: TId;
  /** Overall sensitivity gain for this axis. */
  readonly weight: number;
  /** Steepness exponent for acute deficit spike: (1 - m) / (m + epsilon)^power. */
  readonly power: number;
  /** Floor preventing division by zero at m = 0. */
  readonly epsilon: number;
  /** Gentle residual slope active even in surplus (enables regimes like Safety -> Comfort). */
  readonly surplusSlope: number;
  /** Optional margin threshold below which the axis is in its acute regime (default 0.35). */
  readonly acuteThreshold?: number;
}

export interface DriveCoupling<TId extends string = string> {
  /** Source drive whose raw urgency influences the target. */
  readonly from: TId;
  /** Target drive being amplified (strength > 0) or suppressed (strength < 0). */
  readonly to: TId;
  readonly strength: number;
}

export interface DriveWebConfig<TId extends string = string> {
  readonly axes: readonly DriveAxisSpec<TId>[];
  readonly couplings: readonly DriveCoupling<TId>[];
}

export interface DriveWebResult<TId extends string = string> {
  readonly margins: Readonly<Record<TId, number>>;
  readonly rawUrgencies: Readonly<Record<TId, number>>;
  readonly urgencies: Readonly<Record<TId, number>>;
  /** Normalized non-negative shares summing to 1.0 across all axes. */
  readonly shares: Readonly<Record<TId, number>>;
  readonly regimes: Readonly<Record<TId, DriveRegime>>;
  readonly dominant: TId;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Nonlinear urgency curve for a single homeostatic margin `m in [0, 1]`.
 * Spikes steeply near `m -> 0` (acute deficit), stays smooth and positive
 * while `m < 1` (surplus gradient), and reaches 0 at `m = 1`.
 */
export function computeRawUrgency(margin: number, spec: DriveAxisSpec): number {
  const m = clamp01(margin);
  const deficit = 1 - m;
  const eps = Math.max(1e-6, spec.epsilon);
  const acuteTerm = deficit / Math.pow(m + eps, spec.power);
  const surplusTerm = spec.surplusSlope * deficit;
  return Math.max(0, spec.weight * (acuteTerm + surplusTerm));
}

export function classifyAxisRegime(margin: number, acuteThreshold = 0.35): DriveRegime {
  return clamp01(margin) < acuteThreshold ? "acute" : "surplus";
}

/**
 * Evaluates a coupled drive web from current normalized margins in [0, 1].
 * Deterministic canonical iteration order (axis order in `config.axes`).
 */
export function evaluateDriveWeb<TId extends string>(
  config: DriveWebConfig<TId>,
  inputMargins: Readonly<Record<TId, number>>,
): DriveWebResult<TId> {
  if (config.axes.length === 0) {
    throw new Error("DriveWebConfig must contain at least one axis.");
  }

  const margins = {} as Record<TId, number>;
  const rawUrgencies = {} as Record<TId, number>;
  const urgencies = {} as Record<TId, number>;
  const shares = {} as Record<TId, number>;
  const regimes = {} as Record<TId, DriveRegime>;

  for (const axis of config.axes) {
    const m = clamp01(inputMargins[axis.id]);
    margins[axis.id] = m;
    rawUrgencies[axis.id] = computeRawUrgency(m, axis);
    urgencies[axis.id] = rawUrgencies[axis.id];
    regimes[axis.id] = classifyAxisRegime(m, axis.acuteThreshold ?? 0.35);
  }

  for (const edge of config.couplings) {
    if (edge.from === edge.to) continue;
    const src = rawUrgencies[edge.from];
    if (src === undefined || urgencies[edge.to] === undefined) continue;
    urgencies[edge.to] = urgencies[edge.to] + edge.strength * src;
  }

  let total = 0;
  let dominant = config.axes[0]!.id;
  let maxUrgency = -1;

  for (const axis of config.axes) {
    const u = Math.max(0, urgencies[axis.id]);
    urgencies[axis.id] = u;
    total += u;
    if (u > maxUrgency) {
      maxUrgency = u;
      dominant = axis.id;
    }
  }

  if (total > 0) {
    for (const axis of config.axes) {
      shares[axis.id] = urgencies[axis.id] / total;
    }
  } else {
    const uniform = 1 / config.axes.length;
    for (const axis of config.axes) {
      shares[axis.id] = uniform;
    }
  }

  return { margins, rawUrgencies, urgencies, shares, regimes, dominant };
}
