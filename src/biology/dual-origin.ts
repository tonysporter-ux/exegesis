/**
 * An alternative route to sexual-reproduction: composing two
 * independently-generated origin fields into one world, rather than
 * tuning a single field's generation parameters.
 *
 * The tuning scans recorded in docs/ARCHITECTURE.md found that no
 * single-field knob (resolution, step count, interference kind,
 * asteroid bombardment) ever produced two separate multicellular
 * organisms within "encounter" range of each other, across ~850 real
 * trials. The likely reason: `mutualCoupling`/`interferenceKind` feed
 * System B's *local* value into System A's dynamics at that same
 * position. That locality is exactly what makes cross-system
 * elevation (the LUCA/LECA criterion) possible at all -- but it also
 * means every instance of cross-system complexity in a given
 * simulation tends to be pulled toward wherever A and B already
 * happen to be co-active, which empirically is one region per
 * simulation, not several independent ones. A single field, in other
 * words, doesn't really have "two chances" at producing a qualifying
 * niche in two different places; it has one strong local
 * attractor.
 *
 * This module tests the alternative: don't try to coax two organisms
 * out of one simulation. Run two separate, causally-independent
 * `generateOriginField` calls (two different seeds) and splice their
 * already-computed glob/LECA results into one shared, larger canvas at
 * a controlled distance. This is a worldbuilding composition, not a
 * new physics step: each half's LUCA/LECA candidates must already
 * have been computed from that half's own real, correctly-normalized
 * channel data (findLucaCandidateNiches/findLecaCandidateNiches on the
 * real OriginField), never recomputed against a synthetic blended
 * channel array -- blending the raw channels before recomputing would
 * silently change the global mean/std those z-score elevation tests
 * depend on, fabricating a result neither field actually produced.
 * Because proximity checks (multicellular.ts, sexual-reproduction.ts)
 * only read `resolution` + `globs`, never `channels`, composing at the
 * glob-position level is sound without touching that machinery.
 *
 * The composed canvas pads `gap` cells on *both* sides of the seam
 * (not just between the two halves) so the toroidal wraparound doesn't
 * accidentally create a second, unintended near-adjacency at the far
 * edge -- without that, a glob near field A's x=0 edge and one near
 * field B's far edge could register as "close" via wraparound even
 * though no actual buffer separates them there.
 */

import type { IndividuatedGlob } from "@core/types";
import type { LecaCandidateNiche } from "./leca";
import {
  findSexualReproductionCandidates,
  type ProximityField,
  type SexualReproductionCandidate,
} from "./sexual-reproduction";

/** `resolution` is the composed canvas's WIDTH (field A + 2*gap + field
 * B); `height` is each field's own original resolution, unchanged --
 * the two fields sit side by side sharing the same Y band, so Y
 * wraparound must stay at the original per-field size or each field's
 * own internal Y-proximity checks silently break (see toroidalDistance
 * in multicellular.ts). This is exactly what ProximityField's optional
 * `height` exists for. */
export type ComposedField = ProximityField & { readonly globs: readonly IndividuatedGlob[] };

/** Keeps field B's glob ids from colliding with field A's once they
 * share one glob list. Large enough that no real glob count ever
 * reaches it. */
const ID_OFFSET = 1_000_000;

export interface GeometryField {
  readonly resolution: number;
  readonly globs: readonly IndividuatedGlob[];
}

/**
 * Shifts every glob's X coordinate by `dx` cells, wrapping at the
 * field's own resolution. A torus has no privileged edge: this changes
 * nothing about the field's own internal geometry (every pairwise
 * distance, and therefore every cooperation/LUCA/LECA result already
 * computed from it, is identical before and after) -- it only changes
 * which side faces outward once composed with another field. This is
 * why it operates on glob positions alone, not a full `OriginField`:
 * it deliberately doesn't try to rotate `channels` to match, because
 * nothing downstream of composition (multicellular.ts,
 * sexual-reproduction.ts) ever reads channel data again.
 */
export function rotateFieldX(field: GeometryField, dx: number): GeometryField {
  const { resolution } = field;
  return {
    resolution,
    globs: field.globs.map((g) => ({
      ...g,
      centroidX: (((g.centroidX + dx) % resolution) + resolution) % resolution,
    })),
  };
}

/**
 * Rotates a field so the named globs (typically one organism's
 * members) sit just inside its `edge` -- "west" (facing a field placed
 * before it) or "east" (facing a field placed after it) -- without any
 * member crossing the 0/resolution seam. This is a legitimate world-
 * authoring choice, not cherry-picking a result: picking which side of
 * a periodic region faces its neighbor is exactly the kind of decision
 * composing two regions into one world already requires (same spirit
 * as choosing the gap itself), and it changes nothing the field's own
 * physics produced.
 *
 * Rotating by the organism's MEAN x (an earlier version of this
 * function) is unsafe: if the target lands near 0 or resolution-1, one
 * member can individually wrap around while another doesn't, splitting
 * what was one cohesive, non-wrapping cluster into two halves that now
 * straddle the seam -- which breaks exactly the kind of within-field
 * wraparound-dependent pair that composition is supposed to leave
 * alone (the organism was real and cohesive before rotation; this
 * would make it spuriously fall apart only because of how we chose to
 * orient it, not because of anything the field itself produced).
 * Rotating by the organism's full span (min/max x), with a margin kept
 * clear of the seam, keeps every member on the same side.
 */
export function rotateToFaceEdge(
  field: GeometryField,
  memberGlobIds: readonly number[],
  edge: "west" | "east",
  margin: number = 3,
): GeometryField {
  const members = field.globs.filter((g) => memberGlobIds.includes(g.id));
  if (members.length === 0) return field;
  const xs = members.map((g) => g.centroidX);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const shift = edge === "west" ? margin - minX : field.resolution - 1 - margin - maxX;
  return rotateFieldX(field, shift);
}

/**
 * Places field B's globs `gap` cells east of field A's, with another
 * `gap` cells of buffer reserved past field B before the canvas wraps
 * back to field A -- see module comment for why both sides need it.
 * Assumes `fieldA.resolution === fieldB.resolution` (both halves the
 * same size); that's not a hard requirement of the math below, just
 * the only case this has been exercised against.
 */
export function composeOriginFields(
  fieldA: GeometryField,
  fieldB: GeometryField,
  gap: number,
): ComposedField {
  const resolution = fieldA.resolution + gap + fieldB.resolution + gap;
  const xOffsetB = fieldA.resolution + gap;
  const globsA = fieldA.globs;
  const globsB = fieldB.globs.map((g) => ({
    ...g,
    id: g.id + ID_OFFSET,
    centroidX: g.centroidX + xOffsetB,
  }));
  // height stays each field's own original resolution -- NOT the
  // inflated combined width -- so each field's own internal Y-wrap
  // proximity checks keep working exactly as they did standalone.
  return { resolution, height: fieldA.resolution, globs: [...globsA, ...globsB] };
}

export function composeLecaCandidates(
  lecaA: readonly LecaCandidateNiche[],
  lecaB: readonly LecaCandidateNiche[],
): LecaCandidateNiche[] {
  return [...lecaA, ...lecaB.map((c) => ({ ...c, globId: c.globId + ID_OFFSET }))];
}

/**
 * Composes field A and field B at the given gap and checks whether the
 * combination reaches sexual reproduction. `lecaA`/`lecaB` must be
 * each field's own real LECA-candidate list (computed against that
 * field's own channels) -- see module comment for why that can't be
 * recomputed from the composed canvas.
 */
export function trySexualReproductionFromComposedFields(
  fieldA: GeometryField,
  lecaA: readonly LecaCandidateNiche[],
  fieldB: GeometryField,
  lecaB: readonly LecaCandidateNiche[],
  gap: number,
): SexualReproductionCandidate[] {
  const composed = composeOriginFields(fieldA, fieldB, gap);
  const combinedLeca = composeLecaCandidates(lecaA, lecaB);
  return findSexualReproductionCandidates(composed, combinedLeca);
}
