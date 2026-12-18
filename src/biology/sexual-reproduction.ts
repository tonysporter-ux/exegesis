/**
 * multicellular -> sexual reproduction: the fourth rung.
 *
 * The real transition isn't "one organism gets even bigger" -- it's
 * TWO separate, independently-cooperating organisms encountering each
 * other closely enough to exchange material, as opposed to one
 * organism's cells simply continuing to recruit more of themselves.
 * Structurally that means two different things need to both be true,
 * not one bigger version of the multicellular test:
 *
 *  1. The world has at least two SEPARATE multicellular organisms --
 *     not just more LECA niches total, but niches that group into (via
 *     the exact same proximity rule multicellular.ts uses) at least
 *     two distinct clusters, each itself already multicellular (size
 *     >= 2). Two isolated single-cell LECA niches don't count; two
 *     isolated ORGANISMS do.
 *  2. At least one niche from one organism is close enough to at least
 *     one niche from a *different* organism to plausibly interact --
 *     using a looser threshold than intra-organism proximity (an
 *     "encounter" range, not a "cooperation" range), since two
 *     separate organisms meeting is a weaker, rarer kind of contact
 *     than cells already part of one body. If this threshold were the
 *     same as or tighter than intra-organism proximity, the two
 *     "organisms" would already have been merged into one by
 *     multicellular.ts's own grouping -- so this rung is necessarily
 *     testing a genuinely different, looser kind of contact, not a
 *     relabeled version of the same one.
 *
 * Nothing here models actual recombination or genetic exchange; this
 * is the structural precondition (two independent lineages able to
 * meet) in the same spirit as multicellular.ts being proximity without
 * modeling real signaling.
 */

import type { OriginField, IndividuatedGlob } from "@core/types";
import { findLecaCandidateNiches, type LecaCandidateNiche } from "./leca";
import { PROXIMITY_RADII_MULTIPLIER, toroidalDistance } from "./multicellular";

/** `resolution` doubles as the canvas width; `height` defaults to it
 * (every real `OriginField` is square). The only case `height` is ever
 * set explicitly is dual-origin.ts's composed canvas, which is wider
 * than tall by construction -- see toroidalDistance's comment in
 * multicellular.ts for why that distinction has to exist at all. */
export interface ProximityField {
  readonly resolution: number;
  readonly height?: number;
  readonly globs: readonly IndividuatedGlob[];
}

/** Looser than PROXIMITY_RADII_MULTIPLIER on purpose -- see module
 * comment: this has to be a genuinely different (larger) threshold or
 * the two organisms it's checking between would never have ended up
 * as two organisms in the first place.
 *
 * Exported (previously kept private -- see drives.ts's history of
 * briefly exporting then reverting this) for a second, different real
 * need: drives.ts's closeness-scaled social repulsion/attraction uses
 * this SAME real threshold to normalize how close a candidate pair
 * currently is relative to the range they were found within, rather
 * than inventing a separate distance scale. */
export const ENCOUNTER_RADII_MULTIPLIER = PROXIMITY_RADII_MULTIPLIER * 2;

export interface Organism {
  readonly memberGlobIds: readonly number[];
}

export interface SexualReproductionCandidate {
  readonly organismA: Organism;
  readonly organismB: Organism;
  readonly distance: number;
}

/** Union-find over LECA niches using the same proximity rule
 * multicellular.ts uses, so "one organism" means exactly the same
 * thing here as it does there. */
export interface GroupIntoOrganismsOptions {
  /** EXPERIMENTAL, default false (unchanged production behavior): two
   * touching members only actually union into one organism if their
   * `compatibilityAllele`s match -- an allorecognition-style
   * fuse-vs-reject gate (see leca.ts's `LecaCandidateNiche.
   * compatibilityAllele` doc comment for the full rationale and
   * biological precedent). A member with no `compatibilityAllele` at
   * all is always treated as compatible with anything (missing data
   * never blocks a union that would otherwise happen) -- this is
   * deliberately permissive so partial data never silently changes
   * behavior for candidates that were never given an allele. */
  readonly compatibilityGate?: boolean;
}

export function groupIntoOrganisms(
  field: ProximityField,
  lecaCandidates: readonly LecaCandidateNiche[],
  options: GroupIntoOrganismsOptions = {},
): Organism[] {
  const { resolution, globs } = field;
  const height = field.height ?? resolution;
  const lecaByGlobId = new Map(lecaCandidates.map((c) => [c.globId, c]));
  const members = lecaCandidates
    .map((c) => globs.find((g) => g.id === c.globId))
    .filter((g): g is NonNullable<typeof g> => g !== undefined);
  const compatible = (idA: number, idB: number): boolean => {
    if (!options.compatibilityGate) return true;
    const alleleA = lecaByGlobId.get(idA)?.compatibilityAllele;
    const alleleB = lecaByGlobId.get(idB)?.compatibilityAllele;
    if (alleleA === undefined || alleleB === undefined) return true;
    return alleleA === alleleB;
  };

  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = id;
    while (parent.get(cur) !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (const m of members) parent.set(m.id, m.id);
  for (let i = 0; i < members.length; i++) {
    const radiusA = Math.sqrt(members[i]!.size / Math.PI);
    for (let j = i + 1; j < members.length; j++) {
      const radiusB = Math.sqrt(members[j]!.size / Math.PI);
      const distance = toroidalDistance(
        members[i]!.centroidX,
        members[i]!.centroidY,
        members[j]!.centroidX,
        members[j]!.centroidY,
        resolution,
        height,
      );
      if (
        distance <= (radiusA + radiusB) * PROXIMITY_RADII_MULTIPLIER &&
        compatible(members[i]!.id, members[j]!.id)
      ) {
        union(members[i]!.id, members[j]!.id);
      }
    }
  }

  const groups = new Map<number, number[]>();
  for (const m of members) {
    const root = find(m.id);
    const list = groups.get(root) ?? [];
    list.push(m.id);
    groups.set(root, list);
  }
  return [...groups.values()].map((memberGlobIds) => ({ memberGlobIds }));
}

/** Aggregate, size-weighted centroid + total size for one organism --
 * same convention drives.ts's own organismCentroid already uses (plain
 * weighted average, no toroidal wraparound correction, consistent with
 * how this project already treats organism centroids elsewhere).
 * Exported for metabolism.ts, which needs the exact same real
 * aggregate position/size to match a tracked organism's continuity
 * across persistence windows, rather than a second, separately
 * invented aggregation rule. */
export function aggregateCentroid(
  memberGlobIds: readonly number[],
  globById: ReadonlyMap<number, IndividuatedGlob>,
): { x: number; y: number; totalSize: number } {
  const members = memberGlobIds.map((id) => globById.get(id)).filter((g): g is IndividuatedGlob => g !== undefined);
  const totalSize = members.reduce((s, g) => s + g.size, 0);
  const x = members.reduce((s, g) => s + g.centroidX * g.size, 0) / totalSize;
  const y = members.reduce((s, g) => s + g.centroidY * g.size, 0) / totalSize;
  return { x, y, totalSize };
}

export interface FindCandidatesOptions {
  /** Default false: candidacy is the per-member-niche-pair closest
   * approach (see this function's own doc comment below) -- every
   * existing caller/test (evolveOneRung's real sexual-reproduction
   * criterion, checkSapience, drives.ts's default social behavior)
   * keeps using exactly that, unchanged.
   * When true, candidacy instead compares each organism's AGGREGATE
   * centroid and size (sqrt(totalSize/pi), same formula
   * emergence.ts's organismRadius already uses for massInertia) rather
   * than checking every member-niche pair individually. This is the
   * second structural fix flagged in ARCHITECTURE.md's "Correction"
   * entry: reach grows with the SQUARE ROOT of accreted size instead
   * of combinatorially with member count (every niche pair is an
   * independent chance for a close approach, so more members means
   * more chances regardless of whether any individual niche got
   * bigger) -- a real cap on how much accretion can widen reach, not
   * an arbitrary new limit. */
  readonly aggregateReach?: boolean;
}

/**
 * Finds every pair of distinct multicellular organisms close enough to
 * count as a plausible encounter. An empty result -- including a world
 * with only one multicellular organism, which has no second one to
 * meet -- is a valid, expected outcome: this is deliberately a harder,
 * narrower bar than multicellular, and most multicellular worlds are
 * expected to fail it.
 *
 * `field` only needs `resolution` + `globs`, same as multicellular.ts
 * -- see dual-origin.ts, which hands this a synthetic composed field
 * with no real channels. Only rely on the `lecaCandidates` default
 * when `field` really is a full `OriginField`.
 */
export function findSexualReproductionCandidates(
  field: ProximityField,
  lecaCandidates: readonly LecaCandidateNiche[] = findLecaCandidateNiches(field as OriginField),
  options?: FindCandidatesOptions,
): SexualReproductionCandidate[] {
  const organisms = groupIntoOrganisms(field, lecaCandidates).filter((o) => o.memberGlobIds.length >= 2);
  if (organisms.length < 2) return [];

  const { resolution, globs } = field;
  const height = field.height ?? resolution;
  const globById = new Map(globs.map((g) => [g.id, g]));

  const candidates: SexualReproductionCandidate[] = [];
  for (let i = 0; i < organisms.length; i++) {
    for (let j = i + 1; j < organisms.length; j++) {
      if (options?.aggregateReach) {
        const aggA = aggregateCentroid(organisms[i]!.memberGlobIds, globById);
        const aggB = aggregateCentroid(organisms[j]!.memberGlobIds, globById);
        const radiusA = Math.sqrt(aggA.totalSize / Math.PI);
        const radiusB = Math.sqrt(aggB.totalSize / Math.PI);
        const distance = toroidalDistance(aggA.x, aggA.y, aggB.x, aggB.y, resolution, height);
        const threshold = (radiusA + radiusB) * ENCOUNTER_RADII_MULTIPLIER;
        if (distance <= threshold) {
          candidates.push({ organismA: organisms[i]!, organismB: organisms[j]!, distance });
        }
        continue;
      }
      let best: number | undefined;
      for (const idA of organisms[i]!.memberGlobIds) {
        const a = globById.get(idA);
        if (!a) continue;
        const radiusA = Math.sqrt(a.size / Math.PI);
        for (const idB of organisms[j]!.memberGlobIds) {
          const b = globById.get(idB);
          if (!b) continue;
          const radiusB = Math.sqrt(b.size / Math.PI);
          const distance = toroidalDistance(a.centroidX, a.centroidY, b.centroidX, b.centroidY, resolution, height);
          const threshold = (radiusA + radiusB) * ENCOUNTER_RADII_MULTIPLIER;
          if (distance <= threshold && (best === undefined || distance < best)) {
            best = distance;
          }
        }
      }
      if (best !== undefined) {
        candidates.push({ organismA: organisms[i]!, organismB: organisms[j]!, distance: best });
      }
    }
  }
  return candidates;
}
