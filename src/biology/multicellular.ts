/**
 * LECA -> multicellular: the third rung.
 *
 * Real multicellularity isn't "many independent single-celled
 * organisms happen to exist in the same world" -- it's cells that
 * cooperate, which requires them to be close enough to actually
 * interact (adhesion, signaling, shared resources) rather than being
 * isolated accidents of the same origin field. So this doesn't just
 * count LECA niches; it requires at least two that are close enough,
 * relative to their own size, to plausibly influence each other --
 * the structural precondition for coordination, not coordination
 * itself (nothing here models actual signaling or division of labor;
 * that's further up the ladder, not yet designed).
 *
 * "Close enough" is defined relative to each niche's own radius rather
 * than a fixed grid distance, for the same reason IAS's own friction
 * threshold is adaptive to each world's own distribution rather than a
 * fixed magic number: a niche's natural zone of influence scales with
 * its own size, not with the grid's absolute units.
 */

import type { OriginField } from "@core/types";
import { findLecaCandidateNiches, type LecaCandidateNiche } from "./leca";

/** How many niche-radii apart two LECA niches can be and still count
 * as close enough to plausibly interact. 3x their combined radius is
 * generous relative to a typical niche's own tight footprint, without
 * being so large that it stops meaning anything (half the grid, say).
 * Exported so sexual-reproduction.ts uses the exact same definition of
 * "one organism" that this rung does, rather than a second one that
 * could silently drift out of sync with it. */
export const PROXIMITY_RADII_MULTIPLIER = 3;

export interface MulticellularCandidateGroup {
  readonly globIdA: number;
  readonly globIdB: number;
  readonly distance: number;
}

/** `height` defaults to `width` -- every real OriginField is a square
 * grid, so every existing call site (passing one resolution number)
 * keeps behaving exactly as before. The separate `height` only exists
 * for dual-origin.ts's composed canvas, which is wider than it is tall
 * (two fields placed side by side): without it, inflating the single
 * modulus to fit the cross-field gap would also inflate the Y-axis
 * wraparound, silently breaking each field's own internal Y-wraparound
 * proximity checks (a real bug caught via a synthetic positive-control
 * test, not a finding about the IAS -- see dual-origin.ts). */
export function toroidalDistance(ax: number, ay: number, bx: number, by: number, width: number, height: number = width): number {
  const dx = Math.min(Math.abs(ax - bx), width - Math.abs(ax - bx));
  const dy = Math.min(Math.abs(ay - by), height - Math.abs(ay - by));
  return Math.sqrt(dx * dx + dy * dy);
}

/** The midpoint between two points on the same torus `toroidalDistance`
 * measures distance on -- NOT the naive `(a+b)/2`, which is wrong
 * whenever the two points are closer going the "short way" around an
 * edge than straight across (e.g. x=1 and x=69 on a 70-wide grid are 2
 * apart via wraparound, but their naive midpoint, x=35, sits on the far
 * side of the grid from both of them). For each axis, if going around
 * is shorter than going direct, the midpoint is taken on the wrapped
 * side instead, then folded back into [0, width) / [0, height). Used
 * by reproduction.ts to place an offspring genuinely *between* its two
 * parent niches, not at a point neither parent is actually near. */
export function toroidalMidpoint(ax: number, ay: number, bx: number, by: number, width: number, height: number = width): { x: number; y: number } {
  const mid = (a: number, b: number, size: number): number => {
    const direct = Math.abs(a - b);
    if (direct <= size - direct) {
      return (a + b) / 2;
    }
    // Wrapped path is shorter: shift b around to the direct side of a,
    // average, then fold the result back into [0, size).
    const shiftedB = b > a ? b - size : b + size;
    const m = (a + shiftedB) / 2;
    return ((m % size) + size) % size;
  };
  return { x: mid(ax, bx, width), y: mid(ay, by, height) };
}

/** Reflects point `a` through point `b` on the same torus
 * `toroidalDistance` measures distance on: the result is as far past
 * `b`, in the same direction, as `a` was before it -- i.e. `b` ends up
 * exactly at the midpoint of `a` and the result. Takes the shortest
 * (possibly wrapped) path from `a` to `b` as "the direction", the same
 * way `toroidalDistance` takes the shortest path as "the distance", so
 * reflecting across a torus edge produces a point on the correct side
 * rather than the far side of the grid. Used by reproduction.ts's
 * offset placement to put an offspring on the far side of its
 * dominant parent, away from the other parent, rather than exactly
 * between them (see toroidalMidpoint for that). */
export function toroidalReflect(ax: number, ay: number, bx: number, by: number, width: number, height: number = width): { x: number; y: number } {
  const reflect = (a: number, b: number, size: number): number => {
    let delta = b - a;
    if (Math.abs(delta) > size - Math.abs(delta)) {
      delta = delta > 0 ? delta - size : delta + size;
    }
    return ((b + delta) % size + size) % size;
  };
  return { x: reflect(ax, bx, width), y: reflect(ay, by, height) };
}

/**
 * Finds every pair of LECA-candidate niches close enough to count as
 * potentially cooperating. An empty result -- including a world with
 * only a single LECA niche, which by definition has no partner to be
 * close to -- is a valid, expected outcome: most LECA worlds are
 * expected to fail this, the same way most LUCA worlds fail LECA.
 *
 * `field` only needs `resolution` + `globs` -- proximity is purely
 * geometric and never reads channel data. This is intentionally
 * narrower than `OriginField`, so dual-origin.ts can hand this a
 * synthetic composed field with no real channels at all (see that
 * file). Only rely on the `lecaCandidates` default when `field` really
 * is a full `OriginField` with real channels; a composed field has
 * none, so always pass `lecaCandidates` explicitly for one of those.
 */
export function findMulticellularCandidateGroups(
  field: Pick<OriginField, "resolution" | "globs">,
  lecaCandidates: readonly LecaCandidateNiche[] = findLecaCandidateNiches(field as OriginField),
): MulticellularCandidateGroup[] {
  if (lecaCandidates.length < 2) return [];
  const { resolution, globs } = field;

  const groups: MulticellularCandidateGroup[] = [];
  for (let i = 0; i < lecaCandidates.length; i++) {
    const globA = globs.find((g) => g.id === lecaCandidates[i]!.globId);
    if (!globA) continue;
    const radiusA = Math.sqrt(globA.size / Math.PI);
    for (let j = i + 1; j < lecaCandidates.length; j++) {
      const globB = globs.find((g) => g.id === lecaCandidates[j]!.globId);
      if (!globB) continue;
      const radiusB = Math.sqrt(globB.size / Math.PI);
      const distance = toroidalDistance(globA.centroidX, globA.centroidY, globB.centroidX, globB.centroidY, resolution);
      if (distance <= (radiusA + radiusB) * PROXIMITY_RADII_MULTIPLIER) {
        groups.push({ globIdA: globA.id, globIdB: globB.id, distance });
      }
    }
  }
  return groups;
}
