/**
 * substrate -> LUCA: the first rung of the biology ladder, and the
 * only one implemented so far (see index.ts). Everything past LUCA
 * remains a genuine open design question, not faked here.
 *
 * What counts as "a world where life could first take hold" is
 * grounded entirely in the origin field's own measured structure, not
 * hand-authored per world and not biased toward success — some worlds
 * are expected to fail this (see the empirical research this is built
 * from: scripts/kri-*, scripts/similar-worlds-*, scripts/bombardment-*
 * in this repo's history found worlds that durably self-organize into
 * total monoculture and never produce a single candidate niche). A
 * world with zero candidate niches stays at "substrate" — that is a
 * real, valid outcome, not a bug to route around.
 *
 * The test, in the project's own abstract vocabulary (no Earth-physics
 * or Earth-biology terms, per core/types.ts's own stated intent):
 *
 *  1. DURABLE: the niche is one of IAS's own individuated globs that
 *     passed its persistence check (stability >= 0.5) and has enough
 *     extent to matter (size >= 5 cells) -- the same bar used
 *     throughout this project's own glob/niche language, not a new one
 *     invented for biology.
 *  2. MUTUALLY REINFORCING ACROSS BOTH SYSTEMS: a niche driven by only
 *     one of the two coupled reaction-diffusion systems (System A:
 *     density/energy, or System B: cohesion/volatility alone) is a
 *     single self-contained process, not an exchange between two
 *     independent ones. A niche where channels from BOTH systems are
 *     simultaneously elevated is real cross-system coupling -- the
 *     minimum structural precondition for something like metabolism
 *     (a cycle that depends on more than one independent process
 *     feeding into it), as opposed to a single pattern repeating on
 *     its own. This is deliberately a structural test, not a chemistry
 *     simulation: IAS's channels are pre-physical gradients, not real
 *     chemicals.
 *
 * Known limitation: IndividuatedGlob does not record each glob's exact
 * cell membership (only centroid + size + dominant channel +
 * stability), so this approximates each candidate's footprint as a
 * disk of the recorded size centered on the recorded centroid, and
 * samples the origin field's real channel grids within that disk. For
 * a non-circular glob this is an approximation of its true shape, not
 * exact membership -- precise enough to have reliably separated real
 * worlds in practice, but worth tightening (by having IAS retain real
 * cell membership) if this rung's criteria get refined later.
 */

import type { FieldChannelName, IndividuatedGlob, OriginField } from "@core/types";

export const SYSTEM_A_CHANNELS: ReadonlySet<FieldChannelName> = new Set(["density", "energy"]);
export const SYSTEM_B_CHANNELS: ReadonlySet<FieldChannelName> = new Set(["cohesion", "volatility"]);
export const ALL_CHANNELS: readonly FieldChannelName[] = ["density", "energy", "cohesion", "volatility"];

/** Same bar IAS itself uses to call a glob durable (see ias/index.ts's
 * persistence check): stable and large enough to be a real niche, not
 * a one-instant artifact of the adaptive friction threshold. */
const MIN_STABILITY = 0.5;
const MIN_SIZE = 5;

/** How far above a channel's own grid-wide mean a niche's local
 * average must sit to count as "elevated" there -- half a standard
 * deviation, the same adaptive-to-this-world-distribution principle
 * IAS's own friction threshold uses, rather than a fixed absolute
 * number that would mean different things in different worlds. */
const ELEVATION_STD_MULTIPLIER = 0.5;

export interface LucaCandidateNiche {
  readonly globId: number;
  readonly size: number;
  readonly stability: number;
  readonly elevatedChannels: readonly FieldChannelName[];
}

export interface RegionalStatsOption {
  /** EXPERIMENTAL, default undefined (unchanged production behavior:
   * every niche's elevation is measured against the WHOLE grid's own
   * mean/std). When set, elevation is instead measured against a local
   * window around each candidate niche -- a disk of radius
   * `windowRadiusMultiplier` times that niche's own radius -- rather
   * than the grid-wide statistic. The motivation: at much larger
   * resolution, a single strong locus inflates the grid-wide mean/std
   * for every other region too, so a second, independently-real but
   * weaker niche elsewhere can fail the "elevated above the grid's own
   * mean" test purely because of how strong the FIRST niche happens to
   * be -- a non-local effect baked into using one global statistic for
   * the whole field. A local window makes each niche's qualification
   * depend only on its own neighborhood, which is the most direct way
   * to let a single large run host more than one independently-
   * qualifying niche without zoning or dispersal (see
   * docs/ARCHITECTURE.md and scripts/regional-stats-scan.ts). Whether
   * this measurably increases multi-niche worlds, and what multiplier
   * is "regional" without being so small it's dominated by noise, are
   * open empirical questions, not assumed here. */
  readonly regional?: { readonly windowRadiusMultiplier: number };
}

/** Local window stats for one niche: mean/std of each channel within a
 * disk of radius `windowRadiusMultiplier * niche's own radius`, instead
 * of the whole grid. Reuses `diskCells`'s own size->radius conversion by
 * passing a synthetic size for the larger window disk -- the same trick
 * leca.ts already uses for its smaller core disk. */
export function regionalStats(
  glob: Pick<IndividuatedGlob, "centroidX" | "centroidY" | "size">,
  resolution: number,
  channels: Readonly<Record<FieldChannelName, Float64Array>>,
  windowRadiusMultiplier: number,
): { mean: Record<FieldChannelName, number>; std: Record<FieldChannelName, number> } {
  const ownRadius = Math.max(1, Math.sqrt(glob.size / Math.PI));
  const windowRadius = ownRadius * windowRadiusMultiplier;
  const windowCells = diskCells(
    { centroidX: glob.centroidX, centroidY: glob.centroidY, size: Math.PI * windowRadius * windowRadius },
    resolution,
  );
  // Excludes the niche's OWN footprint from its background: a baseline
  // that includes the very structure being tested for elevation is a
  // weaker test than one that doesn't (the niche inflates its own
  // comparison point), so this treats the window as an annulus --
  // background around the niche, not a disk that re-includes it.
  const ownCells = new Set(diskCells(glob, resolution));
  const backgroundCells = windowCells.filter((i) => !ownCells.has(i));
  const sampleCells = backgroundCells.length > 0 ? backgroundCells : windowCells;
  const resultMean = {} as Record<FieldChannelName, number>;
  const resultStd = {} as Record<FieldChannelName, number>;
  for (const c of ALL_CHANNELS) {
    const grid = channels[c];
    const values = sampleCells.map((i) => grid[i] ?? 0);
    resultMean[c] = mean(values);
    resultStd[c] = populationStd(values);
  }
  return { mean: resultMean, std: resultStd };
}

export function mean(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function populationStd(xs: readonly number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

/** Approximate disk footprint for a glob, wrapping toroidally like
 * everything else in this simulation. See the module-level limitation
 * note above. Exported so leca.ts can reuse it (including with a
 * synthetic smaller `size` to get a smaller concentric disk, for its
 * core-vs-shell check). */
export function diskCells(glob: Pick<IndividuatedGlob, "centroidX" | "centroidY" | "size">, resolution: number): number[] {
  const radius = Math.max(1, Math.sqrt(glob.size / Math.PI));
  const rCeil = Math.ceil(radius);
  const cx = Math.round(glob.centroidX);
  const cy = Math.round(glob.centroidY);
  const cells: number[] = [];
  for (let dy = -rCeil; dy <= rCeil; dy++) {
    for (let dx = -rCeil; dx <= rCeil; dx++) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const x = (((cx + dx) % resolution) + resolution) % resolution;
      const y = (((cy + dy) % resolution) + resolution) % resolution;
      cells.push(y * resolution + x);
    }
  }
  return cells;
}

/**
 * The actual substrate -> LUCA test. Returns every durable, cross-
 * system-complex niche in the field -- an empty array is a valid,
 * expected result for a world that never produces one.
 */
export function findLucaCandidateNiches(
  field: OriginField,
  options: RegionalStatsOption = {},
): LucaCandidateNiche[] {
  const { resolution, channels, globs } = field;

  // Computed once, unconditionally -- still used as-is by default, and
  // kept around as a fallback for a glob whose regional window somehow
  // ends up empty (shouldn't happen since diskCells always includes the
  // glob's own centroid, but cheap insurance rather than a crash).
  const globalMean: Record<FieldChannelName, number> = {} as Record<FieldChannelName, number>;
  const globalStd: Record<FieldChannelName, number> = {} as Record<FieldChannelName, number>;
  for (const c of ALL_CHANNELS) {
    const values = Array.from(channels[c]);
    globalMean[c] = mean(values);
    globalStd[c] = populationStd(values);
  }

  const candidates: LucaCandidateNiche[] = [];
  for (const glob of globs) {
    if (glob.stability < MIN_STABILITY || glob.size < MIN_SIZE) continue;

    const stats = options.regional
      ? regionalStats(glob, resolution, channels, options.regional.windowRadiusMultiplier)
      : { mean: globalMean, std: globalStd };

    const cells = diskCells(glob, resolution);
    const elevated: FieldChannelName[] = [];
    for (const c of ALL_CHANNELS) {
      const grid = channels[c];
      const localMean = mean(cells.map((i) => grid[i] ?? 0));
      if (localMean > stats.mean[c] + ELEVATION_STD_MULTIPLIER * stats.std[c]) {
        elevated.push(c);
      }
    }

    const hasSystemA = elevated.some((c) => SYSTEM_A_CHANNELS.has(c));
    const hasSystemB = elevated.some((c) => SYSTEM_B_CHANNELS.has(c));
    if (hasSystemA && hasSystemB) {
      candidates.push({ globId: glob.id, size: glob.size, stability: glob.stability, elevatedChannels: elevated });
    }
  }
  return candidates;
}
