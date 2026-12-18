/**
 * Morphotype — a first, structurally-grounded cut at biotic diversity
 * among multicellular organisms, built entirely from data the biology
 * ladder already computes (LECA's own core/shell system assignment --
 * see leca.ts), not from an invented trait list.
 *
 * Derivation (see docs/ARCHITECTURE.md's "morphology survey" entries
 * for the full numbers): a real survey of 179 organisms across 6000
 * seeds (resolution 48), run as two independent 3000-seed batches that
 * agreed with each other, found every real multicellular organism's
 * member niches cluster into one of three categorical patterns:
 *
 *  - B-DOMINANT (every member's LECA core is System B): 77.7% of real
 *    organisms, larger (avg niche size ~22.5), highly stable (~0.86),
 *    and the ONLY lineage that ever grew past 3 niches in either
 *    batch (up to 6 observed) -- a durable, size-scaling morphotype.
 *  - A-DOMINANT (every member's LECA core is System A): 14.5%, roughly
 *    half the niche size of B-dominant (~11.1), slightly less stable,
 *    and capped at 3 niches in EVERY sample observed across both
 *    independent batches -- never once grew larger.
 *  - MIXED (at least one A-core and one B-core niche cooperating in
 *    the same organism): 7.8%, the rarest category, and the least
 *    stable on average (~0.79) -- cross-lineage cooperation is the
 *    exception, consistent with this architecture's own rich-get-
 *    richer coupling dynamic found throughout the sexual-reproduction
 *    investigation (one region's coupling tends to pull toward a
 *    single dominant locus, not an even mix).
 *
 * This is deliberately NOT named "plant" / "animal" here: the engine's
 * own channel names (density/energy/cohesion/volatility) are
 * documented in core/types.ts as pre-physical and non-Earth-physics by
 * design, so attaching a specific biological metaphor to "B-core" vs
 * "A-core" is a narrative/worldbuilding choice for each world to make,
 * not a fact this module asserts. What IS asserted here is the
 * structural classification and its measured signature -- real,
 * reproducible differences in size, stability and growth ceiling --
 * which is the actual precondition for calling two organisms
 * "different kinds of thing" in this project's own posit -> plot ->
 * revise method, same as every earlier rung.
 */

import type { OriginField } from "@core/types";
import { toroidalDistance } from "./multicellular";
import type { LecaCandidateNiche } from "./leca";
import type { Organism } from "./sexual-reproduction";

export type Morphotype = "b-dominant" | "a-dominant" | "mixed";

export interface MorphotypeClassification {
  readonly morphotype: Morphotype;
  readonly memberCount: number;
  readonly avgSize: number;
  readonly avgStability: number;
  /** Max pairwise member distance, in units of the organism's own
   * average member radius -- how spread out it is relative to its own
   * scale, not raw grid units (the same normalization the morphology
   * survey used, so a classification here is directly comparable back
   * to the numbers in this module's own doc comment). */
  readonly spreadRadii: number;
}

/**
 * Classifies one already-identified multicellular organism (2+
 * cooperating LECA niches -- see sexual-reproduction.ts's
 * `groupIntoOrganisms`, the shared definition of "one organism" used
 * throughout this layer) by its member niches' core-system pattern,
 * plus the structural signature (size/stability/spread) that pattern
 * was found to correlate with.
 *
 * `field` only needs `resolution` + `globs` (+ optional `height` for a
 * non-square composed canvas, same convention as multicellular.ts and
 * sexual-reproduction.ts) -- this never reads channel data, only the
 * glob records and the LECA core/shell facts already computed about
 * them.
 */
export function classifyMorphotype(
  organism: Organism,
  field: Pick<OriginField, "resolution" | "globs"> & { height?: number },
  lecaCandidates: readonly LecaCandidateNiche[],
): MorphotypeClassification {
  if (organism.memberGlobIds.length < 2) {
    throw new Error("classifyMorphotype: organism must have at least 2 members (see multicellular.ts's own bar)");
  }

  const lecaById = new Map(lecaCandidates.map((c) => [c.globId, c]));
  const globById = new Map(field.globs.map((g) => [g.id, g]));
  const members = organism.memberGlobIds.map((id) => {
    const leca = lecaById.get(id);
    const glob = globById.get(id);
    if (!leca || !glob) {
      throw new Error(`classifyMorphotype: glob ${id} is missing its LECA or glob record -- was this organism built from the same field/lecaCandidates pair?`);
    }
    return { leca, glob };
  });

  const coreSystems = new Set(members.map((m) => m.leca.coreSystem));
  const morphotype: Morphotype =
    coreSystems.size > 1 ? "mixed" : coreSystems.has("B") ? "b-dominant" : "a-dominant";

  const avgSize = members.reduce((s, m) => s + m.glob.size, 0) / members.length;
  const avgStability = members.reduce((s, m) => s + m.glob.stability, 0) / members.length;
  const avgRadius = members.reduce((s, m) => s + Math.sqrt(m.glob.size / Math.PI), 0) / members.length;

  const resolution = field.resolution;
  const height = field.height ?? resolution;
  let maxDist = 0;
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      const a = members[i]!.glob;
      const b = members[j]!.glob;
      const d = toroidalDistance(a.centroidX, a.centroidY, b.centroidX, b.centroidY, resolution, height);
      maxDist = Math.max(maxDist, d);
    }
  }

  return {
    morphotype,
    memberCount: members.length,
    avgSize,
    avgStability,
    spreadRadii: avgRadius > 0 ? maxDist / avgRadius : 0,
  };
}
