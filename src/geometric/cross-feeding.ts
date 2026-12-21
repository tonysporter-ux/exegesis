/**
 * Cross-feeding -- wiring the chamber/metabolism roadmap's five
 * geometric stages (see docs/ARCHITECTURE.md: field regeneration,
 * openings, chambers, particle shape-classes, reactive chord
 * surfaces/transformation) into the Chemical Field Lab's own live
 * tick loop, as a real, small energy economy between neighboring
 * circles -- the step those five stages were explicitly building
 * toward and explicitly NOT yet doing.
 *
 * TRIGGER CONDITION, measured before being chosen, not assumed: the
 * two "obvious" literal triggers were both measured against the real
 * running lab (cluster start, multiple seeds, real `step()`/field
 * economy) and found to be effectively dead code at this population's
 * actual dynamics:
 * - Gating on model.ts's own real BOND relationship: bonds themselves
 *   are extremely rare and fragile once a population grows past its
 *   starting cluster -- only 20 of 100,000 ticks (one seed) had ANY
 *   bond at all, and the adhere count stopped climbing almost
 *   immediately.
 * - Gating on the EXACT site facing a given neighbor (model.ts's own
 *   `facingSite(dir)`, the real geometry `adhere`/`transfer` use):
 *   measured at 223 of 112,020,005 adjacent-pair-tick samples across
 *   5 seeds x 100,000 ticks -- 0.00%. Most circles hold at most one
 *   or two chords (see chemical-field.ts's own REGEN_RATE comment:
 *   even under the stage-1 fix, 2+-chord circles stay a small
 *   minority), and the odds that one of a circle's few chords happens
 *   to touch the ONE specific site (of 12) facing a PARTICULAR
 *   neighbor compound on top of that chord rarity -- the same "correct
 *   but dead code" trap chemical-field.ts's own UPTAKE_RATE history
 *   documents, not a one-off coincidence.
 * This module gates on mere lattice ADJACENCY instead (reusing
 * model.ts's own DIRS/cellKey occupancy check -- the same cheap test
 * model.ts's own step() already runs every tick for its own pair
 * proposals, just without requiring the proposal to have become, or
 * stayed, a persisted bond), paired with each circle's own best
 * (highest-degree) opening rather than specifically whichever one
 * faces that neighbor. Measured at 533 of 993,736 samples (3 seeds x
 * 20,000 ticks) -- 0.054%, roughly 250x more frequent than the exact-
 * facing-site condition, and genuinely selective once triggered (not
 * degenerate): shape-fit succeeded 81.6% of the time one direction,
 * 79.9% the other, both directions at once only 61.5%.
 *
 * STATED PLAINLY, this is a deliberate simplification, not a claim
 * about what "really" happens geometrically: a circle's own strongest
 * opening may not be the one physically nearest this particular
 * neighbor. Chosen because requiring that precision was measured to
 * be vanishingly rare, the same way chemical-field.ts's own ambient
 * regeneration was chosen over a bigger one-time pool once the
 * one-time pool was measured to guarantee eventual starvation. Future
 * work could route this through a specific chamber/opening pairing if
 * chambers.ts is ever extended to expose which openings border which
 * side of a circle -- it does not yet (chambers.ts only counts
 * regions).
 *
 * THE REAL CONSEQUENCE: CROSS_FEED_AMOUNT (1, the same flat magnitude
 * model.ts's own existing bonded-pair "transfer" rule already moves)
 * passes from one circle's own energy to the other's, independently
 * in each direction, only when metabolism.ts's own `reactAtOpening`
 * composed with particles.ts's own `fitsOpening` says the donor's
 * transformed particle fits the receiver's own best opening. Guarded
 * against going negative exactly the way model.ts's own `transfer`
 * guards `from.energy < 1` -- so this never creates or destroys
 * energy, one circle's debit is the exact other's credit, and
 * model.ts's own closed energy ledger stays closed exactly, the same
 * as every other mechanism built across this whole roadmap. Logged
 * under model.ts's own existing "transfer" rule label (the same
 * convention chemical-field.ts's own `starve`/`attemptDivision` use
 * for "fragment"/"grow"), with `field.crossFed` as this module's own
 * dedicated counter for the real cause -- same pattern as
 * `field.starved`/`field.divided`.
 *
 * THE PARTICLE ITSELF is synthesized fresh each tick from whichever
 * species currently holds the highest concentration at a circle's own
 * field cell -- a read-only snapshot of real field data, not a
 * persistent object. This does NOT convert chemical-field.ts's scalar
 * concentrations into real discrete particles (stage 4's own header
 * comment already scoped that conversion as separate future work);
 * `dominantSpecies` below never debits the field cell it reads --
 * `exploitField` remains the only thing that drains one.
 */
import { DIRS, cellKey, type Circle, type Graph, type State } from "./model";
import { SPECIES, type ChemicalField, type Species } from "./chemical-field";
import { openings, type Opening } from "./openings";
import { makeParticle, fitsOpening } from "./particles";
import { reactAtOpening } from "./metabolism";

/** Flat amount cross-feeding moves per successful direction per tick --
 * deliberately the same magnitude as model.ts's own existing bonded-
 * pair "transfer" rule, not a separately tuned number. */
export const CROSS_FEED_AMOUNT = 1;

/** A circle's single highest-degree opening, or undefined if it has
 * none (an empty chord graph has no openings at all). Ties go to the
 * lower site index -- openings() already returns sites in ascending
 * order and this only ever replaces the running best on a STRICT
 * improvement, so the first (lowest-site) maximum wins deterministically. */
export function bestOpening(graph: Graph): Opening | undefined {
  const list = openings(graph);
  if (list.length === 0) return undefined;
  let best = list[0]!;
  for (const o of list) if (o.degree > best.degree) best = o;
  return best;
}

/** The species currently holding the highest concentration at a
 * circle's own field cell -- read-only; never debits the cell it
 * reads. Falls back to SPECIES[0] for a cell outside the field's own
 * area (shouldn't happen for any real circle inside a consistent
 * AREA_RADIUS, but never assumed -- same defensive stance
 * exploitField's own header comment states for a missing cell). Ties
 * go to the lowest species index, for the same reason bestOpening's
 * ties do: deterministic, not an arbitrary Map-iteration artifact. */
export function dominantSpecies(field: ChemicalField, q: number, r: number): Species {
  const concentrations = field.cells.get(cellKey(q, r));
  if (!concentrations) return SPECIES[0]!;
  let bestIndex = 0;
  for (let k = 1; k < concentrations.length; k++) if (concentrations[k]! > concentrations[bestIndex]!) bestIndex = k;
  return SPECIES[bestIndex]!;
}

function logCrossFeed(state: State, field: ChemicalField, from: Circle, to: Circle, viaKind: Opening["kind"], atSite: number): void {
  field.crossFed++;
  state.counts.transfer++;
  state.events.push({ tick: state.tick, circle: from.id, rule: "transfer", text: `cross-fed ${CROSS_FEED_AMOUNT} energy to ${to.id} (${viaKind}-shaped particle accepted at site ${atSite})` });
  if (state.events.length > 200) state.events.shift();
}

/** One direction of a potential exchange: does `from`'s own best
 * opening, reacted on, produce a particle that fits `to`'s own best
 * opening? If so, move CROSS_FEED_AMOUNT of energy from `from` to
 * `to` -- guarded against `from` going negative, exactly as
 * model.ts's own `transfer` rule guards itself. */
function tryDirection(state: State, field: ChemicalField, from: Circle, to: Circle, fromOpening: Opening, toOpening: Opening): void {
  const particle = makeParticle(dominantSpecies(field, from.q, from.r), fromOpening.kind);
  const transformed = reactAtOpening(particle, fromOpening);
  if (!fitsOpening(transformed, toOpening)) return;
  if (from.energy < CROSS_FEED_AMOUNT) return;
  from.energy -= CROSS_FEED_AMOUNT;
  to.energy += CROSS_FEED_AMOUNT;
  logCrossFeed(state, field, from, to, transformed.shape, toOpening.site);
}

/**
 * For every pair of circles currently occupying adjacent lattice
 * cells, attempts a cross-feed in each direction independently (a
 * pair may transfer in neither, one, or both directions in the same
 * tick). See header comment for why adjacency (not a persisted bond
 * or exact facing-site match) is the trigger, and what the real
 * energy consequence is.
 */
export function crossFeedAdjacentCircles(state: State, field: ChemicalField): void {
  const occupancy = new Map(state.circles.map((c) => [cellKey(c.q, c.r), c]));
  for (const circle of state.circles) {
    for (let d = 0; d < 3; d++) {
      // Only directions 0..2: the mirror directions 3..5 would revisit
      // the same unordered pair from the other side, same discipline
      // chemical-field.ts's own stepChemicalField uses for diffusion.
      const [dq, dr] = DIRS[d]!;
      const other = occupancy.get(cellKey(circle.q + dq, circle.r + dr));
      if (!other) continue;
      const myOpening = bestOpening(circle.graph), otherOpening = bestOpening(other.graph);
      if (!myOpening || !otherOpening) continue;
      tryDirection(state, field, circle, other, myOpening, otherOpening);
      tryDirection(state, field, other, circle, otherOpening, myOpening);
    }
  }
}
