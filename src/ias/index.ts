/**
 * IAS — origin-field generation ("big bang" layer).
 *
 * Grounded in an actual reaction-diffusion simulation (Gray-Scott model)
 * rather than static noise: two chemical systems evolve over real
 * timesteps and self-organize into discrete, recurring structures. This
 * is a concrete instance of the "Lala" process-ontology design —
 * continuous processes individuating into stable patterns through their
 * own dynamics, not objects assigned from the start and not a heuristic
 * layered on top of noise after the fact.
 *
 * System A produces the density/energy channels; System B produces
 * cohesion/volatility, with B's feed rate locally modulated by A's
 * energy field each step — a real coupling between the two systems,
 * not an independent pair merely compared afterward. "Friction" (where
 * globs individuate) is computed from the correlated structure this
 * coupling actually produces, as a z-scored local correlation across
 * channels, not an arbitrary formula.
 *
 * Glob stability is measured, not assumed: after detection, both
 * systems keep running for PERSISTENCE_CHECK_STEPS more steps, and
 * stability is the fraction of a glob's cells still high-friction
 * afterward. A region that was high-friction for one instant but
 * dissolves isn't treated as a stable structure just because it was
 * detected — this treats a glob the way Whitehead treats an "object":
 * a recurring process, verified by whether it recurs, not a label
 * applied to a single snapshot.
 *
 * Open design questions not yet addressed here (see docs/ARCHITECTURE.md):
 * - deriving environmental pressure properties (fertility, scarcity,
 *   accessibility, predictability) from this simulation's real behavior
 * - how a telos should bias underdetermined features without
 *   hard-scripting toward sapience
 */

import type { RngStream } from "@core/rng";
import type {
  FieldChannelName,
  IndividuatedGlob,
  OriginField,
  WorldId,
} from "@core/types";
import {
  createGrayScottState,
  step,
  type GrayScottParams,
} from "./reaction-diffusion";

const CHANNELS: readonly FieldChannelName[] = [
  "density",
  "energy",
  "cohesion",
  "volatility",
];

/** How many timesteps System A/B run before their state is read off as
 * the origin field. Empirically checked (see ias/index.test.ts and the
 * preset table below): at 32x32 resolution, the presets below are still
 * developing at t=500 and essentially stable by t=2000-3000. 2500 is a
 * practical default; dropping it much lower reads patterns mid-formation. */
const DEFAULT_SIMULATION_STEPS = 2500;

/** How strongly System A's energy field perturbs System B's feed rate. */
const COUPLING_STRENGTH = 0.1;

/** How many standard deviations above the friction field's own mean a
 * cell must be to count as part of a glob. An *adaptive* threshold
 * rather than a fixed magic number: each world's coupling produces its
 * own friction distribution, so the threshold is computed relative to
 * that world's own statistics, not tuned once against one simulation
 * and assumed to generalize. Empirically checked (see index.test.ts)
 * at 1.0 standard deviations above the mean. */
const FRICTION_STD_MULTIPLIER = 1.0;

/** Below this, the friction field has no real variation (a channel
 * decayed to flat rather than sustaining a pattern) — without this
 * guard, a near-zero-variance friction field spuriously selects the
 * *entire* grid as a single "glob", since mean + k*std ≈ mean ≈ every
 * cell's value. Caught here and treated as zero individuation for that
 * world, not a nonsensical whole-grid glob. */
const MIN_FRICTION_STD = 1e-6;

/** How many additional timesteps run *after* globs are detected, purely
 * to test whether they persist. A glob is only a genuinely stable
 * structure (Whitehead's point that an "object" is really a recurring
 * process, not a snapshot) if it's still there later -- a region that
 * happened to be high-friction for one instant but dissolves on
 * continued simulation was a passing fluctuation, not real structure.
 * This replaces the previous stability metric (intra-region friction
 * variance), which saturated near 1.0 for nearly every glob and
 * therefore discriminated nothing. */
const PERSISTENCE_CHECK_STEPS = 500;

export interface GenerateOriginFieldOptions {
  readonly world: WorldId;
  readonly rng: RngStream;
  /** Channel grids are resolution x resolution cells. */
  readonly resolution?: number;
  /** Override for faster tests; production code should use the default
   * so patterns have time to actually stabilize. */
  readonly steps?: number;
}

// Diffusion constants fixed at the standard values: with a plain
// 4-neighbor Laplacian stencil and dt=1, the explicit scheme is only
// stable for diffusionU below roughly dx^2/(4*dt) = 0.25. 0.16/0.08 is
// the standard Gray-Scott parameterization (Pearson 1993) and is
// comfortably inside the stable range. (1.0/0.5, tried first, blew
// past that bound and clamp-oscillated into a frozen checkerboard
// within ~10 steps — a numerical artifact, not a real pattern.)
//
// Feed/kill pairs are curated presets, not sampled from the full
// [0,1]^2 space: empirically (see the diagnostic run in the project's
// history), most of that space just decays to a flat steady state —
// only narrow bands actually sustain a Turing pattern at this grid
// size. These five were checked out to t=3000 and confirmed to still
// hold non-trivial structure, not decay to uniform:
const PATTERN_PRESETS: ReadonlyArray<Pick<GrayScottParams, "feedRate" | "killRate">> = [
  { feedRate: 0.0545, killRate: 0.062 }, // "coral"
  { feedRate: 0.0367, killRate: 0.0649 }, // "mitosis"
  { feedRate: 0.035, killRate: 0.065 }, // "spots"
  { feedRate: 0.058, killRate: 0.065 }, // "worms"
  { feedRate: 0.039, killRate: 0.058 }, // "holes"
];

function deriveParams(rng: RngStream): GrayScottParams {
  const preset = rng.pick(PATTERN_PRESETS);
  // Small jitter so the seed still shapes the specific dynamics, not
  // just which of the five presets gets picked.
  const jitter = () => (rng.next() - 0.5) * 0.003;
  return {
    feedRate: preset.feedRate + jitter(),
    killRate: preset.killRate + jitter(),
    diffusionU: 0.16,
    diffusionV: 0.08,
  };
}

export function generateOriginField(
  options: GenerateOriginFieldOptions,
): OriginField {
  const resolution = options.resolution ?? 32;
  const steps = options.steps ?? DEFAULT_SIMULATION_STEPS;

  const rngA = options.rng.child("ias:system-a");
  const rngB = options.rng.child("ias:system-b");
  const paramsA = deriveParams(rngA.child("params"));
  const paramsB = deriveParams(rngB.child("params"));

  const systemA = createGrayScottState(resolution, rngA.child("init"));
  const systemB = createGrayScottState(resolution, rngB.child("init"));

  for (let t = 0; t < steps; t++) {
    step(systemA, paramsA);
    // System B reacts to A's just-updated energy field -- real coupling
    // computed fresh each step, not an independent system compared
    // after the fact.
    step(systemB, paramsB, {
      feedModulation: systemA.v,
      couplingStrength: COUPLING_STRENGTH,
    });
  }

  const channels: Record<FieldChannelName, Float64Array> = {
    density: systemA.u,
    energy: systemA.v,
    cohesion: systemB.u,
    volatility: systemB.v,
  };

  const early = computeFrictionField(channels, resolution);
  const regions = early.threshold === null ? [] : findGlobRegions(early.friction, early.threshold, resolution);

  // Keep simulating past the detection point purely to test whether
  // each region persists. Note this does NOT mutate `channels`: step()
  // replaces state.u/state.v with new arrays rather than writing into
  // the existing ones, so the references captured above stay frozen at
  // the detection-time snapshot while systemA/systemB move on.
  for (let t = 0; t < PERSISTENCE_CHECK_STEPS; t++) {
    step(systemA, paramsA);
    step(systemB, paramsB, {
      feedModulation: systemA.v,
      couplingStrength: COUPLING_STRENGTH,
    });
  }
  const laterChannels: Record<FieldChannelName, Float64Array> = {
    density: systemA.u,
    energy: systemA.v,
    cohesion: systemB.u,
    volatility: systemB.v,
  };
  const later = computeFrictionField(laterChannels, resolution);

  const globs = regions.map((cells, index) =>
    summarizeGlob(index, cells, channels, early.stats, resolution, later),
  );

  return { world: options.world, resolution, channels, globs };
}

interface ChannelStats {
  readonly mean: number;
  readonly std: number;
}

function computeStats(field: Float64Array): ChannelStats {
  const n = field.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += field[i] ?? 0;
  const mean = sum / n;

  let squaredDiffSum = 0;
  for (let i = 0; i < n; i++) {
    const diff = (field[i] ?? 0) - mean;
    squaredDiffSum += diff * diff;
  }
  const std = Math.sqrt(squaredDiffSum / n);

  return { mean, std };
}

function zScore(channels: Record<FieldChannelName, Float64Array>, stats: Record<FieldChannelName, ChannelStats>, channel: FieldChannelName, i: number): number {
  const { mean, std } = stats[channel];
  if (std < 1e-9) return 0;
  const value = channels[channel][i] ?? 0;
  return (value - mean) / std;
}

/** Only the four *cross-system* channel pairs: (density,cohesion),
 * (density,volatility), (energy,cohesion), (energy,volatility).
 * Deliberately excludes (density,energy) and (cohesion,volatility) --
 * those are the U/V pair *within* one Gray-Scott system, which are
 * always strongly anti-correlated simply because U is depleted where
 * V is produced. That's a trivial property of one reaction, not
 * friction *between* the two systems, and including it would drown
 * out the real cross-system signal with a large, uninteresting
 * same-system anti-correlation. */
const CROSS_SYSTEM_PAIRS: ReadonlyArray<readonly [FieldChannelName, FieldChannelName]> = [
  ["density", "cohesion"],
  ["density", "volatility"],
  ["energy", "cohesion"],
  ["energy", "volatility"],
];

interface FrictionField {
  readonly friction: Float64Array;
  readonly stats: Record<FieldChannelName, ChannelStats>;
  /** null when the field has no real spatial variation (degenerate —
   * see MIN_FRICTION_STD) and no threshold can meaningfully apply. */
  readonly threshold: number | null;
}

/**
 * Friction is the average z-scored correlation across the four
 * cross-system channel pairs: where System A's channels and System B's
 * channels deviate from their grid-wide means in a consistent way,
 * that's friction -- a real effect of B's feed rate being modulated by
 * A's energy field each step, not an invented comparison between
 * independently-generated fields. The threshold is adaptive (mean + k
 * std of the friction field itself) so it self-calibrates to whatever
 * correlation strength this particular world's coupling produced,
 * rather than assuming one fixed magnitude applies to every world.
 */
function computeFrictionField(
  channels: Record<FieldChannelName, Float64Array>,
  resolution: number,
): FrictionField {
  const size = resolution * resolution;
  const stats = {} as Record<FieldChannelName, ChannelStats>;
  for (const channel of CHANNELS) {
    stats[channel] = computeStats(channels[channel]);
  }

  const friction = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    let reinforcement = 0;
    for (const [channelA, channelB] of CROSS_SYSTEM_PAIRS) {
      reinforcement += zScore(channels, stats, channelA, i) * zScore(channels, stats, channelB, i);
    }
    friction[i] = reinforcement / CROSS_SYSTEM_PAIRS.length;
  }

  const frictionStats = computeStats(friction);
  if (frictionStats.std < MIN_FRICTION_STD) {
    // The friction field has no real spatial variation -- one or both
    // systems decayed to flat rather than sustaining a pattern. No
    // threshold can meaningfully separate "glob" from "not glob" here.
    return { friction, stats, threshold: null };
  }
  const threshold = frictionStats.mean + FRICTION_STD_MULTIPLIER * frictionStats.std;
  return { friction, stats, threshold };
}

function findGlobRegions(
  friction: Float64Array,
  threshold: number,
  resolution: number,
): number[][] {
  const size = resolution * resolution;
  const visited = new Uint8Array(size);
  const regions: number[][] = [];

  for (let start = 0; start < size; start++) {
    if (visited[start] === 1) continue;
    if ((friction[start] ?? 0) < threshold) continue;

    const cells = floodFillRegion(friction, visited, resolution, start, threshold);
    if (cells.length > 0) regions.push(cells);
  }

  return regions;
}

function floodFillRegion(
  friction: Float64Array,
  visited: Uint8Array,
  resolution: number,
  start: number,
  threshold: number,
): number[] {
  const stack: number[] = [start];
  visited[start] = 1;
  const cells: number[] = [];

  while (stack.length > 0) {
    const cell = stack.pop();
    if (cell === undefined) break;
    cells.push(cell);

    const x = cell % resolution;
    const y = Math.floor(cell / resolution);
    const neighbors: ReadonlyArray<readonly [number, number]> = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];

    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= resolution || ny >= resolution) continue;
      const ni = ny * resolution + nx;
      if (visited[ni] === 1) continue;
      if ((friction[ni] ?? 0) < threshold) continue;
      visited[ni] = 1;
      stack.push(ni);
    }
  }

  return cells;
}

/**
 * Stability = persistence: the fraction of this glob's cells that are
 * STILL above a (freshly re-adaptive) friction threshold after
 * PERSISTENCE_CHECK_STEPS more timesteps. 1.0 means the entire region
 * survived unchanged; 0.0 means it fully dissolved (or the whole field
 * degenerated by then -- see MIN_FRICTION_STD). This is a dynamical
 * property of the simulation, not a statistic computed from a single
 * snapshot.
 */
function computePersistence(cells: readonly number[], later: FrictionField): number {
  if (later.threshold === null) return 0;
  const threshold = later.threshold;
  let survived = 0;
  for (const cell of cells) {
    if ((later.friction[cell] ?? 0) >= threshold) survived++;
  }
  return survived / cells.length;
}

function summarizeGlob(
  id: number,
  cells: readonly number[],
  channels: Record<FieldChannelName, Float64Array>,
  stats: Record<FieldChannelName, ChannelStats>,
  resolution: number,
  later: FrictionField,
): IndividuatedGlob {
  let sumX = 0;
  let sumY = 0;
  const channelZMagnitudeTotals: Record<FieldChannelName, number> = {
    density: 0,
    energy: 0,
    cohesion: 0,
    volatility: 0,
  };

  for (const cell of cells) {
    const x = cell % resolution;
    const y = Math.floor(cell / resolution);
    sumX += x;
    sumY += y;
    for (const channel of CHANNELS) {
      channelZMagnitudeTotals[channel] += Math.abs(zScore(channels, stats, channel, cell));
    }
  }

  const n = cells.length;

  let dominantChannel: FieldChannelName = CHANNELS[0] ?? "density";
  let dominantMagnitude = -Infinity;
  for (const channel of CHANNELS) {
    const magnitude = channelZMagnitudeTotals[channel];
    if (magnitude > dominantMagnitude) {
      dominantMagnitude = magnitude;
      dominantChannel = channel;
    }
  }

  return {
    id,
    centroidX: sumX / n,
    centroidY: sumY / n,
    size: n,
    dominantChannel,
    stability: computePersistence(cells, later),
  };
}
