/**
 * Particles -- stage 4 of the chamber/metabolism roadmap (see
 * docs/ARCHITECTURE.md for stages 1-3: field regeneration, openings,
 * chambers). Gives a chemical particle a SHAPE-CLASS alongside its
 * species, and defines the one rule stage 5 will need: whether a
 * particle of a given shape-class can physically fit through a given
 * opening -- per the user's own description, a proto-cell's internal
 * lines mark where openings form, and "the number of lines meeting at
 * a point might change the size or shape of the opening," so a wider
 * opening should admit more shapes than a narrow one, not just more
 * volume of the same shape.
 *
 * SCOPE, stated plainly, same discipline as openings.ts and
 * chambers.ts: this module answers "does this particle fit through
 * this opening," nothing more. It does NOT:
 * - replace chemical-field.ts's scalar per-cell concentrations with
 *   discrete floating particle objects. The user's full vision is
 *   free-floating shaped particles in varying ratios instead of a
 *   scalar field; actually converting the field's data model to that
 *   is a much larger, separate change than one stage should attempt,
 *   and every one of chemical-field.ts's existing tested invariants
 *   (diffusion conservation, the extended regen/absorption ledger)
 *   is written against the scalar representation. This module only
 *   defines what a particle's shape IS and the fit rule stage 5 will
 *   read -- converting the field to use it is future work, not done
 *   here.
 * - model reactive chord surfaces, in-chamber transformation on
 *   contact, or cross-feeding uptake by shape after transformation --
 *   all explicitly stage 5, per the roadmap. fitsOpening below is
 *   pure geometric fit (can this shape physically pass this hole at
 *   all), not what happens to the particle when it does.
 * - change model.ts, chemical-field.ts, openings.ts, or chambers.ts,
 *   and is not wired into the live lab's tick loop.
 *
 * SHAPE-CLASS, the one real design decision this module makes:
 * reuses openings.ts's own three-tier OpeningKind (narrow/wide/
 * complex) as the particle's shape-class, rather than inventing a
 * second, separate taxonomy. This is deliberate, not a shortcut: the
 * entire reason a particle has a shape-class at all is so stage 5 can
 * ask "does this shape fit through that opening" -- if particles and
 * openings were classified on two different scales, every fit check
 * would need its own ad hoc cross-reference table between them,
 * invented out of nothing. Sharing one ordered scale means fit is
 * just a size comparison: a particle fits an opening iff the
 * particle's shape-class is no larger than the opening's kind, using
 * OPENING_KINDS's own declared order (narrow < wide < complex) as the
 * ranking, not a second hardcoded ordering that could silently drift
 * from the first. This also means a "narrow" particle can pass any
 * opening (including another narrow one) while a "complex" particle
 * can only pass a "complex" opening -- matching the user's own image
 * of a single bisecting line making a plain two-way opening, versus
 * several lines converging making a wider, more permissive one.
 */
import { OPENING_KINDS, type Opening, type OpeningKind } from "./openings";
import { SPECIES, type Species } from "./chemical-field";

/** Same three tiers as OPENING_KINDS, re-exported under this module's
 * own name for callers that only care about particles -- kept as a
 * direct alias (not a copy) so the two can never silently diverge;
 * checked in particles.test.ts. */
export const PARTICLE_SHAPE_CLASSES = OPENING_KINDS;
export type ShapeClass = OpeningKind;

export type Particle = {
  readonly species: Species;
  readonly shape: ShapeClass;
};

function rank(kind: OpeningKind): number {
  const i = OPENING_KINDS.indexOf(kind);
  if (i < 0) throw new Error(`rank() called with unknown OpeningKind: ${kind}`);
  return i;
}

/**
 * Pure geometric fit: can a particle of this shape-class physically
 * pass through this opening at all? True iff the opening's kind is at
 * least as large as the particle's shape-class, by OPENING_KINDS's
 * own order. Says nothing about species, reaction, or transformation
 * (stage 5) -- a particle that fits may still be species-incompatible
 * with whatever a future reactive surface requires, and this function
 * does not know or care about that.
 */
export function fitsOpening(particle: Particle, opening: Opening): boolean {
  return rank(particle.shape) <= rank(opening.kind);
}

/** Every opening in the given list this particle could pass through,
 * in the same order they were given. A thin convenience over
 * fitsOpening for the common "which of a chamber's openings work for
 * this particle" question -- not its own separate rule. */
export function openingsFitting(particle: Particle, openings: readonly Opening[]): Opening[] {
  return openings.filter((o) => fitsOpening(particle, o));
}

/** Convenience constructor, mirroring SPECIES/OpeningKind's own
 * literal-union style elsewhere in this roadmap rather than requiring
 * every caller to hand-build the object literal. */
export function makeParticle(species: Species, shape: ShapeClass): Particle {
  return { species, shape };
}

// Re-exported for convenience so a caller only needs this module to
// build particles, without also importing chemical-field.ts directly
// just for the species list.
export { SPECIES };
export type { Species };
