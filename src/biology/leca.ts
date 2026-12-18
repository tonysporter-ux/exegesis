/**
 * LUCA -> LECA: the second rung.
 *
 * The real biological transition LUCA -> LECA is endosymbiosis: a
 * eukaryotic cell isn't just "more of the same" single-process life --
 * it's one previously-independent process permanently incorporated
 * *inside* another, nested, each still doing its own distinct thing
 * (the textbook case: a mitochondrion, descended from an independent
 * organism, living inside a host cell). So this isn't tested as "LUCA
 * but bigger" or "LUCA but more stable" -- it specifically requires a
 * NESTED, two-tier structure: a core dominated by one of the origin
 * field's two systems, inside a surrounding shell dominated by the
 * *other* system, within the same single durable niche.
 *
 * Why "within the same niche" rather than two adjacent niches: IAS's
 * glob detection is connected-component labeling over a friction
 * threshold (see ias/index.ts) -- two genuinely overlapping high-
 * friction regions would already have been merged into one glob by
 * detection itself, so "two separate overlapping globs" essentially
 * cannot appear in the data as such. A radial reversal *inside* one
 * glob -- its own core chemically distinct from its own shell -- is
 * the structurally honest way to find a nested relationship given what
 * IAS actually hands this layer, rather than searching for a shape the
 * upstream detection can't produce.
 *
 * Same known limitation as luca.ts: glob shape is approximated as a
 * disk from centroid + size, not exact membership.
 */

import type { FieldChannelName, OriginField } from "@core/types";
import {
  ALL_CHANNELS,
  SYSTEM_A_CHANNELS,
  SYSTEM_B_CHANNELS,
  diskCells,
  findLucaCandidateNiches,
  mean,
  populationStd,
  regionalStats as regionalStatsFor,
  type LucaCandidateNiche,
  type RegionalStatsOption,
} from "./luca";

/** How strongly a zone's two same-system channels must, combined, sit
 * above that channel's own grid-wide distribution (in standard
 * deviations) before that zone counts as having a dominant system at
 * all. Below this, a zone reads as noise rather than a real signal,
 * and can't anchor one side of a core/shell reversal. */
const MIN_ZONE_SIGNAL = 0.2;

export interface LecaCandidateNiche {
  readonly globId: number;
  readonly coreSystem: "A" | "B";
  readonly shellSystem: "A" | "B";
  /** EXPERIMENTAL, default undefined (unchanged production behavior):
   * a heritable, mutable marker -- analogous to the Fu/HC locus that
   * gates fusion-vs-rejection in colonial ascidians (Botryllus
   * schlosseri) and similar allorecognition systems found convergently
   * across sponges, cnidarians and fungi. Undefined/absent means "no
   * compatibility data, always compatible" (today's unchanged
   * proximity-only grouping). When present, `groupIntoOrganisms`'s
   * optional `compatibilityGate` treats two touching members as
   * fusable only if this value matches; original (non-offspring)
   * niches get theirs from `assignCompatibilityAlleles` (deterministic
   * from the world's own seed, no new randomness source), and
   * offspring inherit + independently mutate theirs in
   * `produceOffspring`, via the exact same discrete-inheritance
   * machinery already used for `coreSystem` -- this is not a new
   * mid-simulation mechanism bolted on to prevent merging; it is a
   * generalization of the genetics system that already exists, run by
   * the same unguided, deterministic rule for every niche, original or
   * offspring alike. See docs/ARCHITECTURE.md for the full rationale
   * and the empirical test of whether it actually changes the
   * merge-to-1 collapse outcome. */
  readonly compatibilityAllele?: number;
  /** EXPERIMENTAL, default undefined (unchanged production behavior):
   * a heritable, mutable continuous dial in [0,1] -- how much of this
   * niche's biology draws on light (cosmos/index.ts's `insolationAt`)
   * rather than only the IAS channels every niche already senses.
   * Unlike `compatibilityAllele` (a discrete identity marker, gated
   * fusion on an exact match), this is a continuous trait in the same
   * category as `size`/`stability` -- so it is always blended (a
   * weighted draw toward one parent plus a bounded mutation jitter),
   * never inherited wholesale from a single parent, regardless of
   * `genetics.inheritance` mode (there is no well-defined "discrete,
   * particulate" version of a continuous dial the way there is for a
   * categorical trait like `coreSystem`). Original (non-offspring)
   * niches get theirs from `assignLightMetabolism`; offspring inherit
   * + mutate theirs in `produceOffspring`, only when BOTH parent
   * niches already carry a value -- missing data on either side never
   * silently invents one, the same permissive-by-absence discipline
   * `compatibilityAllele` already established. See
   * docs/ARCHITECTURE.md's cosmos/light-sensitivity entries for the
   * rationale and whatever this trait is actually found to do once
   * wired into a real drive and run across real seeds. */
  readonly lightMetabolism?: number;
}

/** Deterministically assigns each ORIGINAL (non-offspring) candidate a
 * compatibility allele, derived purely from the world's own root seed
 * and the candidate's globId -- no new RNG stream, no new randomness
 * source, just a hash of data that's already part of the world's
 * initial conditions. `alleleSpaceSize` controls how polymorphic the
 * locus is: a small space means unrelated candidates are often
 * accidentally compatible (gating does little); a large space means
 * unrelated candidates are almost always incompatible (gating is
 * close to "only inherited lineages can ever fuse"), mirroring how
 * Fu/HC's real-world polymorphism (up to ~1000 alleles) makes
 * accidental compatibility between unrelated colonies rare. Pure and
 * side-effect-free: calling this twice on the same candidates returns
 * the same alleles, and it never mutates its input. */
export function assignCompatibilityAlleles(
  candidates: readonly LecaCandidateNiche[],
  rootSeed: number,
  alleleSpaceSize: number,
): LecaCandidateNiche[] {
  return candidates.map((c) => {
    // A small deterministic integer hash (xorshift-style mixing),
    // not a cryptographic one -- this only needs to scatter globId
    // values across the allele space evenly and reproducibly, not
    // resist attack.
    let h = (rootSeed ^ 0x9e3779b9) >>> 0;
    h = Math.imul(h ^ c.globId, 2654435761) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0;
    h = Math.imul(h, 2246822519) >>> 0;
    // The final >>> 0 is load-bearing, not cosmetic: `^` in JS always
    // returns a SIGNED 32-bit result, even when both operands are
    // small and non-negative, so without re-coercing to unsigned here
    // `h` can come out negative -- and `negative % alleleSpaceSize` in
    // JS preserves the sign, silently handing out negative allele
    // values. Caught directly by this function's own test (not
    // assumed away): "assigns an allele within [0, alleleSpaceSize)"
    // failed with -5 before this fix.
    h = (h ^ (h >>> 13)) >>> 0;
    return { ...c, compatibilityAllele: h % alleleSpaceSize };
  });
}

/** Deterministically assigns each ORIGINAL (non-offspring) candidate a
 * lightMetabolism value in [0,1), derived purely from the world's own
 * root seed and the candidate's globId -- same non-cryptographic
 * hash-and-scatter technique as `assignCompatibilityAlleles`, with a
 * different mixing salt (0x27d4eb2f instead of that function's
 * 0x9e3779b9) so the two traits are NOT accidentally correlated via
 * sharing the same hash sequence for the same globId. Pure and
 * side-effect-free: calling this twice on the same candidates returns
 * the same values, and it never mutates its input. */
export function assignLightMetabolism(candidates: readonly LecaCandidateNiche[], rootSeed: number): LecaCandidateNiche[] {
  return candidates.map((c) => {
    let h = (rootSeed ^ 0x27d4eb2f) >>> 0;
    h = Math.imul(h ^ c.globId, 2654435761) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0;
    h = Math.imul(h, 2246822519) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    return { ...c, lightMetabolism: h / 4294967296 };
  });
}

function systemSignal(
  localMean: Readonly<Record<FieldChannelName, number>>,
  globalMean: Readonly<Record<FieldChannelName, number>>,
  globalStd: Readonly<Record<FieldChannelName, number>>,
  system: ReadonlySet<FieldChannelName>,
): number {
  let total = 0;
  for (const c of ALL_CHANNELS) {
    if (!system.has(c)) continue;
    const std = globalStd[c];
    total += std > 0 ? (localMean[c] - globalMean[c]) / std : 0;
  }
  return total;
}

function localMeansFor(
  cells: readonly number[],
  channels: Readonly<Record<FieldChannelName, Float64Array>>,
): Record<FieldChannelName, number> {
  const result = {} as Record<FieldChannelName, number>;
  for (const c of ALL_CHANNELS) {
    const grid = channels[c];
    result[c] = mean(cells.map((i) => grid[i] ?? 0));
  }
  return result;
}

/**
 * Finds every niche with a genuine core/shell system reversal, among
 * the LUCA candidates already present in the field (a niche has to
 * clear the LUCA bar -- durable and cross-system complex overall --
 * before a finer-grained internal structure within it means anything).
 * An empty result is a valid, expected outcome: this is deliberately a
 * harder test than LUCA, and most LUCA-qualifying worlds are expected
 * to fail it.
 */
export function findLecaCandidateNiches(
  field: OriginField,
  lucaCandidates: readonly LucaCandidateNiche[] = findLucaCandidateNiches(field),
  /** EXPERIMENTAL, default undefined (unchanged production behavior).
   * Same regional-window idea as luca.ts's own option, applied to the
   * core/shell signal comparison here instead of the elevation check
   * there. Note this only affects LECA's OWN baseline statistic; if the
   * caller wants `lucaCandidates` itself computed against a regional
   * baseline too (so a niche can qualify for LUCA in the first place
   * without a stronger locus elsewhere masking it), pass candidates
   * already computed with `findLucaCandidateNiches(field, { regional })`
   * rather than relying on this function's own default lookup, which
   * cannot see this parameter (a default expression can only reference
   * parameters declared before it). */
  options: RegionalStatsOption = {},
): LecaCandidateNiche[] {
  const { resolution, channels, globs } = field;

  const globalMean: Record<FieldChannelName, number> = {} as Record<FieldChannelName, number>;
  const globalStd: Record<FieldChannelName, number> = {} as Record<FieldChannelName, number>;
  for (const c of ALL_CHANNELS) {
    const values = Array.from(channels[c]);
    globalMean[c] = mean(values);
    globalStd[c] = populationStd(values);
  }

  const results: LecaCandidateNiche[] = [];
  for (const candidate of lucaCandidates) {
    const glob = globs.find((g) => g.id === candidate.globId);
    if (!glob) continue;

    const baseline = options.regional
      ? regionalStatsFor(glob, resolution, channels, options.regional.windowRadiusMultiplier)
      : { mean: globalMean, std: globalStd };

    const fullCells = diskCells(glob, resolution);
    // Core disk: same centroid, 1/4 the size -> half the radius
    // (area scales with radius^2), giving a concentric smaller disk.
    const coreCells = diskCells({ centroidX: glob.centroidX, centroidY: glob.centroidY, size: glob.size / 4 }, resolution);
    const coreSet = new Set(coreCells);
    const shellCells = fullCells.filter((i) => !coreSet.has(i));
    if (shellCells.length === 0 || coreCells.length === 0) continue;

    const coreMeans = localMeansFor(coreCells, channels);
    const shellMeans = localMeansFor(shellCells, channels);

    const coreA = systemSignal(coreMeans, baseline.mean, baseline.std, SYSTEM_A_CHANNELS);
    const coreB = systemSignal(coreMeans, baseline.mean, baseline.std, SYSTEM_B_CHANNELS);
    const shellA = systemSignal(shellMeans, baseline.mean, baseline.std, SYSTEM_A_CHANNELS);
    const shellB = systemSignal(shellMeans, baseline.mean, baseline.std, SYSTEM_B_CHANNELS);

    if (Math.max(coreA, coreB) < MIN_ZONE_SIGNAL || Math.max(shellA, shellB) < MIN_ZONE_SIGNAL) continue;

    const coreSystem: "A" | "B" = coreA >= coreB ? "A" : "B";
    const shellSystem: "A" | "B" = shellA >= shellB ? "A" : "B";
    if (coreSystem !== shellSystem) {
      results.push({ globId: glob.id, coreSystem, shellSystem });
    }
  }
  return results;
}
