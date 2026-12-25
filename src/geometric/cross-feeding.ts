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
 * STATED PLAINLY, mere lattice adjacency (above) is a deliberate
 * simplification kept as-is: requiring a persisted bond or the exact
 * facing site was measured dead, so mere adjacency is this module's
 * real trigger. A second simplification -- using a circle's single
 * strongest opening wherever on the circle it happens to sit, not
 * specifically one actually close to the side facing this particular
 * neighbor -- was revisited once chamber-topology.ts existed to make
 * "how far is it from here" a real, checkable question. The first
 * attempt at that (gate on whether the facing side's chamber can reach
 * an opening's chamber AT ALL, via chamber-topology.ts's own
 * `chamberAdjacency`) turned out to be VACUOUS, not merely
 * ineffective, once actually checked: a 30,000-trial fuzz run over
 * random chord graphs found the bounded-chamber adjacency graph is
 * ALWAYS fully connected for this geometry, with zero exceptions --
 * every chord's two endpoints sit on the SAME shared boundary circle,
 * so no bounded chamber can ever end up isolated from any other, which
 * means "is X reachable from Y" is true of every pair, always, and a
 * reachability gate changes nothing. `facingOpening` below uses hop-
 * COUNT across `chamberAdjacency` instead (0 hops = the opening's own
 * chamber already touches the facing side; 1 hop = one chord wall
 * away; and so on), preferring the fewest hops and breaking ties by
 * degree -- a real, non-vacuous distinction (reaching a far opening
 * still costs nothing extra in THIS version; see the live-measurement
 * entry in docs/ARCHITECTURE.md for whether hop count changes anything
 * once actually run, the same discipline applied to every other choice
 * in this module). `bestOpening` was originally kept only as the
 * unused, direction-and-distance-blind baseline this was measured
 * against -- see the MULTI-STEP ROUTING entry below for why it now has
 * a real, live job of its own.
 *
 * MULTI-STEP ROUTING, the next step once chamber-topology's own
 * `openingPath` existed: the particle `tryDirection` reacts was, until
 * now, synthesized already "at" `fromOpening` (the exit, direction-
 * aware, facing the neighbor) with no modeled entry point into the
 * circle at all -- a single reaction, nothing upstream of it. That no
 * longer matches what `openingPath`/`reactThroughPath` make possible:
 * a particle can now be picked up at the circle's own best (direction-
 * blind) opening -- `bestOpening`, repurposed from unused baseline to
 * real entry point -- and travel the real geometric route to the exit
 * opening, reacting at every opening it passes along the way, before
 * ever being offered to the neighbor. Measured against a real run (see
 * docs/ARCHITECTURE.md's own entry) before trusting this changes
 * anything for the better, same discipline as every choice above.
 *
 * THE REAL CONSEQUENCE, REVISED after measuring the first version
 * against a real run: the first shipped version moved
 * CROSS_FEED_AMOUNT from the donor's own ENERGY to the receiver's --
 * modeled on model.ts's own bonded-pair `transfer` rule. Measured
 * against a real 50,000-tick/3-seed scatter run (the lab's own actual
 * default mode), this made things WORSE, not better: average frac2+
 * (circles holding 2+ chords) fell from 0.52% with cross-feeding off
 * to 0.26% with it on, and mean chord count roughly halved (0.0210 ->
 * 0.0105). The reason, once looked for: `bestOpening` requires at
 * least one chord, so only a circle that has ALREADY grown a chord
 * can ever be picked as a donor -- meaning the only circles this
 * mechanic could charge were exactly the circles the whole roadmap is
 * trying to help hold onto chords, while a bare, chordless circle
 * paid nothing and could still receive. An energy TAX that falls
 * specifically on construction is the opposite of what stage 1
 * through 5 built toward, and the measurement caught it rather than
 * this staying an assumption.
 *
 * Fixed by sourcing the transfer from the DONOR's own FIELD CELL
 * (the same resource `exploitField` already draws from) instead of
 * the donor's own stored energy -- mirroring `exploitField`'s exact
 * accounting (draw from a cell, credit `state.injected` and
 * `field.totalAbsorbed`, same as any other uptake), just crediting a
 * NEIGHBOR's energy instead of the reader's own. This makes
 * cross-feeding a pure addition for whichever circle holds a matching
 * opening, never a cost to it: the donor's own energy is untouched,
 * so holding a chord next to a shape-compatible neighbor can only
 * ever help, matching what a circle that also holds a receptor chord
 * already gets from `exploitField` reading its own cell. The amount
 * actually credited is capped by what the donor's cell currently
 * holds of the reacted species, same as `exploitField` caps at what a
 * cell actually has.
 *
 * Checked against a real run with this fix: see docs/ARCHITECTURE.md's
 * own entry for the before/after numbers. Logged under model.ts's own
 * existing "transfer" rule label (same convention chemical-field.ts's
 * `starve`/`attemptDivision` use for "fragment"/"grow"), with
 * `field.crossFed` as this module's own dedicated counter -- same
 * pattern as `field.starved`/`field.divided`.
 *
 * THE PARTICLE ITSELF is synthesized fresh each tick from whichever
 * species currently holds the highest concentration at the DONOR's
 * own field cell -- a snapshot of real field data, not a persistent
 * object (stage 4's own header comment already scoped a real
 * discrete-particle conversion as separate future work), starting
 * with the entry opening's own shape (see MULTI-STEP ROUTING above)
 * rather than the exit opening's. Unlike the first version, this
 * module now DOES debit a field cell -- the donor's, by the amount
 * actually credited -- so `exploitField` is no longer this lab's only
 * thing that drains one; both now draw from the same per-species pool
 * the same way, and both are reflected in the same
 * `field.totalAbsorbed` ledger term.
 */
import { DIRS, SITES, cellKey, facingSite, opposite, type Circle, type Graph, type State } from "./model";
import { SPECIES, type ChemicalField, type Species } from "./chemical-field";
import { openings, type Opening } from "./openings";
import { makeParticle, fitsOpening } from "./particles";
import { reactThroughPath } from "./metabolism";
import { chamberTopology, openingPath, type ChamberTopology } from "./chamber-topology";

/** Upper bound on how much a single successful direction can credit
 * per tick -- the real amount is also capped by what the donor's
 * field cell actually holds of the reacted species, same as
 * UPTAKE_RATE caps exploitField. Kept at the same magnitude as
 * UPTAKE_RATE (2) rather than the original flat-transfer design's
 * borrowed "1" -- this is now the same kind of quantity (a capped draw
 * from a field cell), so it should share UPTAKE_RATE's own scale,
 * not the circle-to-circle `transfer` rule's. */
export const CROSS_FEED_AMOUNT = 2;

/** A circle's single highest-degree opening, or undefined if it has
 * none (an empty chord graph has no openings at all). Ties go to the
 * lower site index -- openings() already returns sites in ascending
 * order and this only ever replaces the running best on a STRICT
 * improvement, so the first (lowest-site) maximum wins deterministically.
 *
 * UPDATE: no longer unused -- see `tryDirection` below. Repurposed as
 * the particle's ENTRY opening (the circle's own best, direction-blind
 * uptake site), distinct from `facingOpening`'s direction-aware EXIT
 * opening, now that `openingPath` gives a real route between two
 * named openings of the same circle to travel while reacting. */
export function bestOpening(graph: Graph): Opening | undefined {
  const list = openings(graph);
  if (list.length === 0) return undefined;
  let best = list[0]!;
  for (const o of list) if (o.degree > best.degree) best = o;
  return best;
}

/** Fewest-chord-wall-hops from the given starting chambers to every
 * other chamber, via chamber-topology.ts's own `chamberAdjacency`
 * (breadth-first, undirected -- a chord wall connects its two chambers
 * both ways). The starting chambers themselves are distance 0. Every
 * OTHER chamber is guaranteed a finite distance here (the bounded-
 * chamber adjacency graph is always fully connected for this
 * geometry -- see header comment -- so this never needs an
 * "unreachable" case). */
function chamberDistances(topo: ChamberTopology, roots: readonly number[]): Map<number, number> {
  const neighbors = new Map<number, number[]>();
  for (const e of topo.chamberAdjacency) {
    if (!neighbors.has(e.a)) neighbors.set(e.a, []);
    if (!neighbors.has(e.b)) neighbors.set(e.b, []);
    neighbors.get(e.a)!.push(e.b);
    neighbors.get(e.b)!.push(e.a);
  }
  const dist = new Map<number, number>(roots.map((r) => [r, 0]));
  const queue = [...roots];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const d = dist.get(cur)!;
    for (const n of neighbors.get(cur) ?? []) if (!dist.has(n)) { dist.set(n, d + 1); queue.push(n); }
  }
  return dist;
}

/**
 * The opening on this graph closest, in real chord-wall hops through
 * the circle's own chamber structure, to the side facing the given hex
 * direction -- not merely the circle's single strongest opening
 * wherever it happens to sit (`bestOpening` above, this module's
 * earlier, cruder stand-in). Ties at the same hop distance go to the
 * higher-degree opening, then (within that) the lower site index, same
 * determinism convention as `bestOpening`.
 *
 * "Facing" chambers, the BFS roots: the (up to two) bounded chambers
 * lying behind the two boundary arcs touching model.ts's own
 * `facingSite(dir)` -- the exact site `adhere`/`transfer` already
 * treat as facing that neighbor (chamber-topology.ts's own header
 * comment explains why a single site generally borders two chambers,
 * not one true "the" chamber; both count as distance 0).
 *
 * `topo` is accepted as a parameter (not recomputed internally) so a
 * caller checking several directions for the same circle in one tick
 * -- `crossFeedAdjacentCircles` below always does, since every circle
 * has up to 3 neighbor directions to check -- computes the real
 * planar subdivision once per circle per tick, not once per direction.
 */
export function facingOpening(topo: ChamberTopology, graph: Graph, dir: number): Opening | undefined {
  const site = facingSite(dir);
  const roots = [topo.arcChamber[(site - 1 + SITES) % SITES]!, topo.arcChamber[site]!];
  const distances = chamberDistances(topo, roots);
  let best: Opening | undefined;
  let bestDistance = Infinity;
  for (const o of openings(graph)) {
    const before = distances.get(topo.arcChamber[(o.site - 1 + SITES) % SITES]!)!;
    const after = distances.get(topo.arcChamber[o.site]!)!;
    const distance = Math.min(before, after);
    if (distance < bestDistance || (distance === bestDistance && o.degree > best!.degree)) {
      best = o;
      bestDistance = distance;
    }
  }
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

function logCrossFeed(state: State, field: ChemicalField, from: Circle, to: Circle, amount: number, viaKind: Opening["kind"], atSite: number): void {
  field.crossFed++;
  state.counts.transfer++;
  state.events.push({ tick: state.tick, circle: from.id, rule: "transfer", text: `cross-fed ${amount.toFixed(2)} energy to ${to.id} (${viaKind}-shaped particle accepted at site ${atSite})` });
  if (state.events.length > 200) state.events.shift();
}

/** One direction of a potential exchange: a particle picked up at
 * `from`'s own best (direction-blind) ENTRY opening travels the real
 * geometric route (`openingPath`) to `fromOpening` -- the direction-
 * aware opening actually facing `to` -- reacting at every opening
 * along the way (`reactThroughPath`), not just once. Does the result
 * fit `to`'s own facing opening? If so, draw up to CROSS_FEED_AMOUNT
 * of the reacted species from `from`'s own field cell (never more than
 * the cell actually holds -- same cap discipline `exploitField` uses)
 * and credit it to `to`'s energy. `from`'s own energy is never touched
 * -- see header comment for why this is a deliberate change from the
 * first shipped version.
 *
 * UPDATE, multi-step routing: previously this reacted once, directly
 * at `fromOpening`, with no modeled entry point at all -- the particle
 * was simply synthesized already "at" the facing opening. See the
 * header comment's own entry for why a real entry-to-exit path (using
 * `bestOpening` as entry, now that it has a real job again) replaces
 * that, and for the measured before/after numbers. Takes `fromTopo` --
 * `from`'s own already-computed topology -- rather than recomputing
 * one: `openingPath` needs it too, and `crossFeedAdjacentCircles`'s
 * own per-tick cache already has it sitting there. */
function tryDirection(state: State, field: ChemicalField, from: Circle, to: Circle, fromTopo: ChamberTopology, fromOpening: Opening, toOpening: Opening): void {
  const concentrations = field.cells.get(cellKey(from.q, from.r));
  if (!concentrations) return;
  const entry = bestOpening(from.graph)!; // defined: fromOpening came from openings(from.graph), so it's non-empty
  const path = openingPath(fromTopo, from.graph, entry.site, fromOpening.site);
  const particle = makeParticle(dominantSpecies(field, from.q, from.r), entry.kind);
  const transformed = reactThroughPath(particle, path);
  if (!fitsOpening(transformed, toOpening)) return;
  const speciesIndex = SPECIES.indexOf(transformed.species);
  const amount = Math.min(CROSS_FEED_AMOUNT, concentrations[speciesIndex]!);
  if (amount <= 0) return;
  concentrations[speciesIndex] = concentrations[speciesIndex]! - amount;
  to.energy += amount;
  state.injected += amount;
  field.totalAbsorbed[speciesIndex] = field.totalAbsorbed[speciesIndex]! + amount;
  logCrossFeed(state, field, from, to, amount, transformed.shape, toOpening.site);
}

/**
 * For every pair of circles currently occupying adjacent lattice
 * cells, attempts a cross-feed in each direction independently (a
 * pair may transfer in neither, one, or both directions in the same
 * tick). See header comment for why adjacency (not a persisted bond
 * or exact facing-site match) is the trigger, and `facingOpening`'s
 * own comment for why the opening used is the one actually reachable
 * from the side facing each specific neighbor, not just any opening
 * on the circle.
 */
export function crossFeedAdjacentCircles(state: State, field: ChemicalField): void {
  const occupancy = new Map(state.circles.map((c) => [cellKey(c.q, c.r), c]));
  // One real planar-subdivision computation per circle per tick, reused
  // across however many of its up-to-3 neighbor directions actually
  // have an occupant this tick, rather than recomputing chamberTopology
  // once per direction checked.
  const topologyCache = new Map<number, ChamberTopology>();
  function topologyOf(circle: Circle): ChamberTopology {
    let topo = topologyCache.get(circle.id);
    if (!topo) { topo = chamberTopology(circle.graph); topologyCache.set(circle.id, topo); }
    return topo;
  }
  for (const circle of state.circles) {
    for (let d = 0; d < 3; d++) {
      // Only directions 0..2: the mirror directions 3..5 would revisit
      // the same unordered pair from the other side, same discipline
      // chemical-field.ts's own stepChemicalField uses for diffusion.
      const [dq, dr] = DIRS[d]!;
      const other = occupancy.get(cellKey(circle.q + dq, circle.r + dr));
      if (!other) continue;
      const circleTopo = topologyOf(circle), otherTopo = topologyOf(other);
      const myOpening = facingOpening(circleTopo, circle.graph, d);
      const otherOpening = facingOpening(otherTopo, other.graph, opposite(d));
      if (!myOpening || !otherOpening) continue;
      tryDirection(state, field, circle, other, circleTopo, myOpening, otherOpening);
      tryDirection(state, field, other, circle, otherTopo, otherOpening, myOpening);
    }
  }
}
