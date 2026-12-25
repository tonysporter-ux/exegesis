/**
 * Metabolism -- stage 5, the last stage, of the chamber/metabolism
 * roadmap (see docs/ARCHITECTURE.md for stages 1-4: field
 * regeneration, openings, chambers, particle shape-classes). Ties
 * those four pieces together into the one mechanism the whole
 * roadmap was aimed at: a particle that crosses a chord-bounded
 * opening is transformed by it, and the transformed particle's new
 * shape then decides whether a DIFFERENT circle's openings can take
 * it in -- basic emergent metabolism from shape-matching geometry,
 * per the user's own description, not an authored reaction table.
 *
 * SCOPE, stated plainly, same discipline as stages 2-4: this module
 * is pure, tested against hand-built AND real model.ts chord graphs,
 * and is NOT wired into the Chemical Field Lab's live tick loop.
 * That remaining step -- replacing chemical-field.ts's scalar
 * per-cell concentrations with discrete particles that actually move
 * between real circles in the running simulation -- is real,
 * separate work with its own invariants to design and test (how many
 * particles exist at once, where they sit relative to a circle's own
 * lattice cell, what happens when none of a circle's openings fit an
 * incoming particle) -- explicitly flagged as out of scope in stage
 * 4's own header comment, and still out of scope here. This module
 * finishes the GEOMETRIC half of the vision: given a particle and
 * two circles' real chord graphs, what it becomes and whether it can
 * feed across. Making that the live tick loop's actual particle
 * economy is a distinct next decision, not a continuation of this
 * stage.
 *
 * REACTIVE CHORD SURFACES, the one new invented rule: a particle
 * crossing a specific opening is transformed by that opening's own
 * geometry, not by an arbitrary per-chord id invented out of
 * nothing. Both halves of the transform are read off data the
 * opening already carries (openings.ts's own `site` and `degree`):
 * - SPECIES SHIFT: the particle's species index advances by
 *   (site + degree) mod NUM_SPECIES. Using both the site (which
 *   differs opening to opening, even at the same degree) and the
 *   degree (how many chords converge there) means two openings of
 *   the same kind at different sites react differently -- "distinct
 *   reactive properties," per the user's own phrase, not one
 *   transform per the three coarse kind-tiers.
 * - SHAPE TAKEOVER: the particle's shape-class becomes the
 *   opening's own kind. A reactive surface molds what passes through
 *   it to its own shape -- simple and deterministic, and exactly
 *   what lets transformations compose across a path: enter through a
 *   narrow opening (becomes narrow), exit through a complex one
 *   (becomes complex), each step readable from the opening alone,
 *   with no hidden state carried except the particle itself.
 * Both halves are an invented convention, not derived from any
 * existing rule in model.ts or chemical-field.ts -- no different in
 * kind from RECEPTOR_PAIRS's own invented evenly-spaced species
 * mapping, or openings.ts's own three-tier convention, each stated
 * plainly in its own module rather than disguised as discovered
 * behavior.
 */
import { NUM_SPECIES, SPECIES } from "./chemical-field";
import type { Graph } from "./model";
import { openings, type Opening } from "./openings";
import { openingsFitting, type Particle } from "./particles";

/** How much a particle's species index advances when it crosses this
 * opening -- see header comment: a function of the opening's own
 * site and degree, not a separate invented id. Always in
 * [0, NUM_SPECIES). */
export function reactiveShift(opening: Opening): number {
  return (opening.site + opening.degree) % NUM_SPECIES;
}

/**
 * The one real transformation rule this stage adds: crossing this
 * opening advances the particle's species by reactiveShift and sets
 * its shape to the opening's own kind. Returns a new Particle --
 * never mutates the one passed in, matching this roadmap's existing
 * pure-function style throughout (openings(), chamberCount(),
 * fitsOpening() all do the same).
 */
export function reactAtOpening(particle: Particle, opening: Opening): Particle {
  const currentIndex = SPECIES.indexOf(particle.species);
  const nextIndex = (currentIndex + reactiveShift(opening)) % NUM_SPECIES;
  return { species: SPECIES[nextIndex]!, shape: opening.kind };
}

/** Chains reactAtOpening across a sequence of openings a caller has
 * already chosen -- models a particle crossing several reactive
 * surfaces in turn (e.g. entering one chamber, then leaving through a
 * different opening into the next). This function itself takes no
 * position on whether that sequence is real: it only composes the
 * transform across whatever path is given.
 *
 * UPDATE: a real path source now exists -- chamber-topology.ts's
 * `openingPath(graph, fromSite, toSite)` returns the actual shortest
 * geometric sequence of a circle's own openings between two named
 * ones, built on its own proven `chamberAdjacency`, replacing the
 * "chambers.ts doesn't expose this yet" gap this comment used to flag.
 * reactThroughPath itself is unchanged and still caller-agnostic; using
 * a geometrically real path, instead of an arbitrary one, is a choice
 * for whoever calls it, e.g. `reactThroughPath(particle,
 * openingPath(circle.graph, entrySite, exitSite))`. Whether the live
 * cross-feed tick loop should actually do this -- i.e. whether a
 * particle's current single-reaction-then-fit model should become a
 * multi-step reaction across several of a circle's own openings before
 * reaching a neighbor -- is a separate, not-yet-made design decision;
 * this module and chamber-topology.ts only make the real path
 * available. */
export function reactThroughPath(particle: Particle, path: readonly Opening[]): Particle {
  return path.reduce((p, o) => reactAtOpening(p, o), particle);
}

export type CrossFeedResult = {
  /** The particle after reacting at `via` -- what actually leaves that opening. */
  readonly transformed: Particle;
  /** Whether the transformed particle fits through at least one opening in `into`. */
  readonly accepted: boolean;
  /** Which of `into`'s openings it could actually enter through, if any -- possibly more than one; this module does not pick among them. */
  readonly acceptingOpenings: readonly Opening[];
};

/**
 * The cross-feeding step: a particle reacts at one circle's opening
 * (`via`) on its way out, and the result is tested against a SECOND
 * circle's own openings (`into`) -- "transformed particles may be
 * taken up by other circles depending on new shape," per the user's
 * own description. Does not move or mutate any real circle or field
 * cell; callers decide what the real consequence of `accepted` is
 * (future live-wiring work, not this module).
 */
export function attemptCrossFeed(particle: Particle, via: Opening, into: readonly Opening[]): CrossFeedResult {
  const transformed = reactAtOpening(particle, via);
  const acceptingOpenings = openingsFitting(transformed, into);
  return { transformed, accepted: acceptingOpenings.length > 0, acceptingOpenings };
}

/** All openings of a real chord graph that a given particle could
 * currently enter, unreacted -- a thin convenience composing
 * openings() and openingsFitting() against real model.ts graph data,
 * not a new rule of its own. */
export function enterableOpenings(particle: Particle, graph: Graph): Opening[] {
  return openingsFitting(particle, openings(graph));
}
