/**
 * Chemical field: a multi-species background medium laid over the
 * SAME bounded hex lattice Geometric Circle Chemistry (./model) uses,
 * which circles can only exploit if their own chord graph has grown
 * the specific "receptor" chord for that species -- construction
 * gates access, exactly as asked for. This module does not touch or
 * reimplement model.ts's own circle mechanics (bonding, growth,
 * fragmentation, movement); it reads circles' positions and graphs,
 * and is meant to be stepped alongside `step()` from model.ts, not in
 * place of it.
 *
 * STATED PLAINLY, this is an invented abstraction, not a simulation of
 * real chemistry or real biological nutrient uptake:
 * - The species names (SPECIES, below) are arbitrary flavor labels
 *   for otherwise-interchangeable numeric channels. Nothing about
 *   real carbon, nitrogen or sulfur chemistry is modeled -- there is
 *   no stoichiometry, no reaction network, just a scalar
 *   concentration per species per cell.
 * - RECEPTOR_PAIRS -- which single chord unlocks access to which
 *   species -- is a deliberately simple, evenly-spaced invented
 *   convention (one diametric chord per species, spaced
 *   SITES/NUM_SPECIES sites apart), not derived from anything in
 *   model.ts's own motif/bonding rules. A circle "constructs" access
 *   to a species by growing (via model.ts's own real `grow` rule, or
 *   the operator `mutate` function) the one specific chord assigned
 *   to that species.
 * - Diffusion is a simple, standard pairwise-flux relaxation toward
 *   each cell's hex-neighbor mean, at a single global DIFFUSION_RATE
 *   -- not a real PDE solve, not modeling viscosity, temperature, or
 *   turbulence.
 * - Uptake is capped at UPTAKE_RATE per circle per species per tick,
 *   and is routed through model.ts's own `state.injected` counter
 *   (the same counter model.ts's own abstract energy-reservoir input
 *   uses) -- so model.ts's own `energy()`/`diagnostics()` closed-
 *   ledger check continues to balance exactly, treating this field as
 *   just a second, spatially distributed and construction-gated energy
 *   input source alongside (or instead of) model.ts's existing flat
 *   reservoir. The two input mechanisms are otherwise independent;
 *   run one, both, or neither.
 *
 * CONSERVATION, stated plainly: diffusion moves quantity between
 * adjacent cells only (never created or destroyed); the one sink is
 * `exploitField`, which debits a cell by exactly the amount it credits
 * to a circle's energy and to `field.totalAbsorbed`; the one source is
 * `regenerateField` (below), which credits a cell and `field.totalRegenerated`
 * by the identical amount. So `totalField(field) + field.totalAbsorbed
 * - field.totalRegenerated` (summed per species) is exactly conserved
 * from the field's initial seeding onward, up to floating-point
 * rounding -- tested directly in chemical-field.test.ts. Equivalently:
 * the field is no longer a closed system on its own (regeneration is a
 * deliberate, explicit external inflow -- see regenerateField's own
 * comment for why), but the EXTENDED ledger above still closes exactly;
 * nothing is silently created or destroyed, it is just now accounted
 * for by a third term instead of two.
 *
 * NATURAL LIMITS (applyUpkeep/starve, below): existing is not free.
 * Every circle pays a flat UPKEEP_RATE out of its own energy every
 * tick, win or lose, the same real design model.ts's biology
 * counterpart already uses for its own tracked organisms (see
 * src/biology/metabolism.ts's own header comment: "a flat per-tick
 * upkeep ... reaching zero from cost ... alone is starvation") --
 * reused here as a design precedent, not literally shared code (the
 * two modules' data models are unrelated). A circle that cannot keep
 * its energy non-negative starves: it suffers the exact same real
 * consequence model.ts's own `fragment` rule already applies when
 * structural load collapses integrity (every chord shed back to
 * reserve, graph emptied, integrity reset, every bond released) --
 * triggered here by a different, new cause (unmet upkeep), built from
 * model.ts's own exported helpers (`edgeCount`, `emptyGraph`,
 * `MAX_INTEGRITY`) rather than a reimplementation of `fragment`'s
 * internals, and without editing model.ts itself. This is the real
 * pressure that makes exploiting the field matter: a circle that never
 * grows (and keeps) a receptor chord, or that sits somewhere the field
 * has already been drawn down, runs an energy deficit every tick and
 * eventually starves back to a blank slate. Both starve() and
 * attemptDivision() (below) log under one of model.ts's own existing
 * rule labels ("fragment" / "grow") so model.ts's shared counters stay
 * meaningful, but each also bumps a dedicated `field.starved` /
 * `field.divided` counter so this lab's own diagnostics can report the
 * two causes separately rather than folding a lab-specific event into
 * a count that, from model.ts's own code, could only mean one thing.
 *
 * NATURAL LIMITS, the reward side (attemptDivision, below): a circle
 * that keeps its energy comfortably ahead of upkeep -- at or above
 * DIVISION_THRESHOLD -- buds off a new circle onto an adjacent empty
 * lattice cell, if one exists. The parent's own energy and reserve are
 * each split in half between parent and child (never created or
 * destroyed, so model.ts's own energy()/material() ledgers stay
 * closed through a division exactly as they do through upkeep and
 * starvation); the child starts with an empty chord graph at full
 * integrity, inheriting a stake but no structure -- a plain budding
 * split, not a reimplementation of anything in model.ts.
 */

import { GROW_COST, SITES, cellKey, edgeCount, emptyGraph, hasEdge, inArea, MAX_INTEGRITY, setEdge, type Circle, type Graph, type State } from "./model";

export const NUM_SPECIES = 3;
/** Arbitrary flavor labels for the three channels -- see header comment. */
export const SPECIES = ["carbon", "nitrogen", "sulfur"] as const;
export type Species = (typeof SPECIES)[number];

/** One evenly-spaced diametric chord per species -- see header comment.
 * SITES / NUM_SPECIES must divide evenly for this spacing; asserted
 * once at module load rather than silently producing an uneven map. */
if (SITES % NUM_SPECIES !== 0) throw new Error("SITES must be evenly divisible by NUM_SPECIES for receptor spacing");
const RECEPTOR_STEP = SITES / NUM_SPECIES;
export const RECEPTOR_PAIRS: readonly (readonly [number, number])[] = SPECIES.map((_, k) => {
  const a = (k * RECEPTOR_STEP) % SITES;
  return [a, (a + SITES / 2) % SITES] as const;
});

export const AREA_RADIUS_FIELD = 6; // kept equal to model.ts's own AREA_RADIUS; not imported to avoid a silent coupling if one changes independently -- see chemical-field.test.ts's own cross-check against model.ts's real AREA_RADIUS.
export const DIFFUSION_RATE = 0.15; // fraction of the gradient between two neighboring cells closed per tick, 0..1
// Max units a single circle can draw from its own cell, per species,
// per tick. Originally 0.5, which the header comment called "modest
// relative to UPTAKE_RATE" for UPKEEP_RATE -- but actually running the
// lab (see docs/ARCHITECTURE.md) showed 0.5 made the margin so thin,
// and a grown receptor chord so quickly knocked loose by model.ts's
// own random prune/rearrange rolls, that no circle in 100,000 ticks
// ever climbed past ~2.6 energy from genuine sustained exploitation --
// division was correct but dead code, never reachable without also
// triggering on the population's own initial-energy deposit instead
// (a different, unwanted mechanic; see DIVISION_THRESHOLD's own
// comment). Raised to 1.5, which made first-generation division real
// (see docs/ARCHITECTURE.md), but a further check -- does a division's
// own child ever go on to divide itself? -- found that at 1.5, across
// 121 real divisions over two separate runs, it never once did.
// Raised again to 2, on the same measured basis: a scan (1.5, 2, 2.5,
// 3) against the actual running lab, tracing real parentage, found 1.5
// produces zero multi-generational divisions but 2 produces some (2 in
// an 8-seed x 150,000-tick sample) -- the margin a held receptor nets
// per tick needed to grow again, not just enough for one generation.
export const UPTAKE_RATE = 2;
// Upper bound (exclusive) of each cell's real initial seeded
// concentration per species. Originally 10. Chasing why max observed
// generation depth capped at 2 regardless of UPTAKE_RATE (scanned 2
// through 5, all capped at depth 2 -- see docs/ARCHITECTURE.md) led to
// measuring the field directly: at 10, it is a one-time, non-renewing
// deposit that is down to 4.8% of its starting total by tick 15,000 and
// essentially zero by tick 90,000 of a 150,000-tick run. Every division
// this lab has ever produced happened in that brief early window --
// raising UPTAKE_RATE only shortened the window (same fixed pie,
// consumed faster), which is why it stopped moving generation depth.
// Scanning this constant instead (10, 30, 60, 100, 200, equal-sample
// comparison) found total divisions climbing with it, generation depth
// jumping from 2 to 3-4 at 30 and then plateauing (a second, separate
// ceiling: the fixed-size lattice itself runs out of empty cells).
// Raised to 30 -- the clear win before that plateau, confirmed against
// AREA_RADIUS and DIVISION_THRESHOLD scans that the depth-3-4 ceiling
// past this point was a different bottleneck (see CHORD INHERITANCE
// below), not something a further rise here would fix on its own.
export const INITIAL_CONCENTRATION_MAX = 30;

// AMBIENT REGENERATION, added after INITIAL_CONCENTRATION_MAX was raised
// to 30 still left the field a one-time, non-renewing deposit (see that
// constant's own comment): directly measured, it falls to 4.8% of its
// starting total by tick 15,000 and essentially zero by tick 90,000 of
// a 150,000-tick run, and EVERY division this lab has ever produced
// happened in that brief early window -- confirmed again this pass via
// a direct grow-vs-starve race measurement on circles holding exactly
// one chord: even in the field's richest early moments, a circle lost
// its one chord (to starvation or model.ts's own prune rule) roughly 7
// times for every 1 time it survived long enough to grow a second one
// (12.95% win rate, 8-seed x 100,000-tick sample), and growing is a
// flat 14.6%-per-tick dice roll with no bearing on whether a circle
// has anything to live on. Lowering UPKEEP_RATE by 6x (0.3 -> 0.05)
// barely moved this (13.97% -> 16.80% win rate; 2+-chord population
// share stayed flat at 0.03-0.06%) -- ruling out the upkeep tax's
// magnitude as the real lever. Softening starvation (lose one chord
// instead of the whole graph) and protecting a circle's last chord
// from prune, alone and combined, also left the 2+-chord share pinned
// in the same 0.01-0.06% noise band. Only setting UPKEEP_RATE to
// EXACTLY zero broke the pattern (2+-chord share jumped to 78%) --
// not a continuation of the gradual trend from the rate scan, a sharp
// threshold: against a one-time depleting pool, ANY nonzero constant
// tax guarantees eventual starvation once the local supply runs out,
// no matter how small: a matter of when, not if. Zero upkeep "fixes"
// it by removing the survival pressure entirely, defeating the point
// of the metabolic-upkeep feature. The real fix is making the field
// itself renewable -- a slow, constant, unlimited inflow (new
// chemical always arriving for circles to find), not a bigger
// one-time pile -- so a circle holding a working receptor chord has a
// sustainable long-term income, not a windfall it is guaranteed to
// outlive. Verified in scratch (not yet this module) at RATE 0.05,
// 0.1, 0.2 and CAP 10, 20: even a bare trickle (0.05/tick, well below
// UPTAKE_RATE=2) lifted the 2+-chord population share from the 0.01%
// one-time-pool baseline to 0.37%, and -- unlike every one-time-pool
// variant tried, which always decays toward zero in the run's back
// half -- the LATE-window share (last third of a 150,000-tick run)
// came out higher than the overall average (0.48% vs 0.37%), meaning
// the system trends toward a sustained state instead of decaying into
// dormancy. RATE 0.1 and CAP 20 were the clear, if modest, further
// win before diminishing returns set in (RATE 0.1 vs 0.05 at the same
// cap was nearly identical; CAP 20 vs 10 at the same rate added only a
// little) -- chosen deliberately modest (CAP well below
// INITIAL_CONCENTRATION_MAX=30) to keep real scarcity rather than
// trivialize the economy into the degenerate zero-upkeep case.
export const REGEN_RATE = 0.1;
export const REGEN_CAP = 20;

export type ChemicalField = {
  readonly seed: number;
  rng: number;
  tick: number;
  /** cellKey(q, r) -> concentration per species, length NUM_SPECIES. Only cells within inArea exist as keys. */
  readonly cells: Map<number, number[]>;
  /** Running per-species total ever absorbed by any circle -- one of the three terms in this module's conservation invariant. */
  readonly totalAbsorbed: number[];
  /** Running per-species total ever added by regenerateField -- the other new term in this module's conservation invariant; see REGEN_RATE's own comment. */
  readonly totalRegenerated: number[];
  /** Count of starvation events specifically -- see header comment on why this is tracked separately from model.ts's shared state.counts.fragment. */
  starved: number;
  /** Count of division events specifically -- see header comment on why this is tracked separately from model.ts's shared state.counts.grow. */
  divided: number;
  /** Count of real cross-feed energy transfers specifically -- see
   * cross-feeding.ts's own header comment for why this is tracked
   * separately from model.ts's shared state.counts.transfer (the same
   * reason starved/divided are tracked separately from fragment/grow:
   * the shared counter also includes model.ts's own, unrelated,
   * bonded-pair transfer rule). */
  crossFed: number;
};

/** Same small xorshift32 family model.ts's own (private, unexported)
 * generator uses, reimplemented here rather than imported since
 * model.ts does not export it -- kept independently seeded and
 * independently replayable from the field's own `seed`/`rng`, not
 * coupled to any particular circle State's own rng stream. */
function nextRandom(field: ChemicalField, n: number): number {
  let x = field.rng;
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  field.rng = x >>> 0;
  return field.rng % n;
}

function forEachAreaCell(radius: number, fn: (q: number, r: number) => void): void {
  for (let q = -radius; q <= radius; q++) for (let r = -radius; r <= radius; r++) if (inArea(q, r)) fn(q, r);
}

export function createChemicalField(seed: number): ChemicalField {
  const field: ChemicalField = { seed: seed >>> 0, rng: (seed >>> 0) || 1, tick: 0, cells: new Map(), totalAbsorbed: new Array(NUM_SPECIES).fill(0), totalRegenerated: new Array(NUM_SPECIES).fill(0), starved: 0, divided: 0, crossFed: 0 };
  forEachAreaCell(AREA_RADIUS_FIELD, (q, r) => {
    // Two-decimal real-valued concentrations, not model.ts's own
    // integer-costed convention -- see header comment: diffusion
    // (DIFFUSION_RATE being fractional) makes real-valued cells
    // unavoidable after the first tick regardless of how they start.
    const concentrations = SPECIES.map(() => nextRandom(field, INITIAL_CONCENTRATION_MAX * 100) / 100);
    field.cells.set(cellKey(q, r), concentrations);
  });
  return field;
}

/** Sum of each species' concentration across every cell -- half of this module's conservation invariant (see header comment). */
export function totalField(field: ChemicalField): number[] {
  const totals = new Array(NUM_SPECIES).fill(0);
  for (const concentrations of field.cells.values()) for (let k = 0; k < NUM_SPECIES; k++) totals[k] += concentrations[k]!;
  return totals;
}

/** Flat-top axial directions, same convention as model.ts's own DIRS
 * -- redeclared rather than imported since model.ts does not export
 * its DIRS as part of this module's own public contract (a direct
 * re-export would silently couple this module's hex topology to
 * model.ts's internal naming); duplicated here with the identical six
 * offsets, checked against model.ts's own DIRS in
 * chemical-field.test.ts so the two never silently drift apart. */
const FIELD_DIRS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

/**
 * Diffuses every species one tick via pairwise flux exchange between
 * hex neighbors, computed entirely against a FROZEN pre-tick snapshot
 * (same discipline model.ts's own `step()` states for itself: "every
 * step is evaluated against an immutable copy of the previous state")
 * and only then applied to the live cells -- so a tick's result never
 * depends on the Map's own iteration order, and a cell with several
 * neighbors loses/gains the same real amount per neighbor regardless
 * of which of its neighbors happen to be visited first.
 *
 * Each unordered pair of adjacent cells is still computed exactly
 * once (by only ever stepping in FIELD_DIRS[0..2] from each cell; the
 * mirror directions 3..5 would revisit the same pairs from the other
 * side), so the total quantity moved into one cell exactly equals the
 * total moved out of its neighbor: diffusion alone can never change
 * `totalField`.
 */
export function stepChemicalField(field: ChemicalField): void {
  field.tick++;
  const frozen = new Map([...field.cells].map(([id, concentrations]) => [id, [...concentrations]]));
  for (const [cellId, frozenConcentrations] of frozen) {
    const q = Math.floor(cellId / 128) - 64, r = (cellId % 128) - 64;
    for (let d = 0; d < 3; d++) {
      const [dq, dr] = FIELD_DIRS[d]!;
      const neighborId = cellKey(q + dq, r + dr);
      const frozenNeighbor = frozen.get(neighborId);
      if (!frozenNeighbor) continue;
      const cell = field.cells.get(cellId)!, neighbor = field.cells.get(neighborId)!;
      for (let k = 0; k < NUM_SPECIES; k++) {
        const flux = DIFFUSION_RATE * (frozenConcentrations[k]! - frozenNeighbor[k]!) * 0.5;
        cell[k] = cell[k]! - flux;
        neighbor[k] = neighbor[k]! + flux;
      }
    }
  }
}

/**
 * Ambient regeneration: every cell below REGEN_CAP for a given species
 * moves up toward it by REGEN_RATE, modeling a slow, constant, external
 * inflow (new chemical always arriving) rather than the field's initial
 * seeding being its only supply -- see REGEN_RATE's own comment for the
 * investigation this replaces a one-time deposit with. Deliberately
 * only ever raises a concentration toward the cap, never lowers one
 * already above it (an earlier version used a plain
 * `Math.min(REGEN_CAP, c + REGEN_RATE)`, which looks equivalent but
 * silently clamps DOWN any cell already above REGEN_CAP -- freshly
 * seeded cells can start as high as INITIAL_CONCENTRATION_MAX=30,
 * above REGEN_CAP=20 -- destroying real concentration instead of just
 * capping future growth; fixed here by only touching cells currently
 * below the cap). A separate step from stepChemicalField (not folded
 * into diffusion) so diffusion's own "exactly conserves total
 * quantity" test keeps testing only diffusion; every unit regenerated
 * is credited to `field.totalRegenerated` so the module's extended
 * conservation invariant (see header comment) still closes exactly.
 */
export function regenerateField(field: ChemicalField): void {
  for (const concentrations of field.cells.values()) {
    for (let k = 0; k < NUM_SPECIES; k++) {
      if (concentrations[k]! >= REGEN_CAP) continue;
      const next = Math.min(REGEN_CAP, concentrations[k]! + REGEN_RATE);
      field.totalRegenerated[k] = field.totalRegenerated[k]! + (next - concentrations[k]!);
      concentrations[k] = next;
    }
  }
}

/**
 * For every circle whose own chord graph currently has the receptor
 * chord for species k (RECEPTOR_PAIRS[k]), draws up to UPTAKE_RATE
 * units of species k from the circle's own cell (never more than the
 * cell actually holds), adds that amount to the circle's energy AND
 * to `state.injected` (see header comment on why), and records it in
 * `field.totalAbsorbed`. A circle whose cell doesn't exist (shouldn't
 * happen inside a consistent AREA_RADIUS, but never assumed) is
 * silently skipped rather than crashing or fabricating a cell.
 */
export function exploitField(state: State, field: ChemicalField): void {
  for (const circle of state.circles) {
    const concentrations = field.cells.get(cellKey(circle.q, circle.r));
    if (!concentrations) continue;
    for (let k = 0; k < NUM_SPECIES; k++) {
      const [a, b] = RECEPTOR_PAIRS[k]!;
      if (!hasEdge(circle.graph, a, b)) continue;
      const amount = Math.min(UPTAKE_RATE, concentrations[k]!);
      if (amount <= 0) continue;
      concentrations[k] = concentrations[k]! - amount;
      circle.energy += amount;
      state.injected += amount;
      field.totalAbsorbed[k] = field.totalAbsorbed[k]! + amount;
    }
  }
}

/** Flat per-tick energy upkeep every circle pays regardless of its
 * own action that tick -- the "natural limit" this module adds. An
 * invented, tunable number like every other constant in this file,
 * deliberately kept modest relative to UPTAKE_RATE: a circle holding
 * exactly one well-maintained receptor over a reasonably stocked cell
 * clears it with a small real margin, but gets no slack for doing
 * nothing. */
export const UPKEEP_RATE = 0.3;

/**
 * Charges every circle UPKEEP_RATE of energy this tick, crediting the
 * identical amount to `state.heat` -- the same ledger convention
 * model.ts's own (unexported) `spend()` uses for every cost it
 * charges, so model.ts's own `energy()`/`diagnostics()` closed-ledger
 * check keeps balancing exactly even though this cost never passes
 * through model.ts's own code. A circle whose energy goes negative
 * from this charge immediately starves (see `starve`, below).
 */
export function applyUpkeep(state: State, field: ChemicalField): void {
  for (const circle of state.circles) {
    circle.energy -= UPKEEP_RATE;
    state.heat += UPKEEP_RATE;
    if (circle.energy < 0) starve(state, field, circle);
  }
}

/** Same real event-log convention model.ts's own (unexported) `event`
 * helper uses -- duplicated here for the same reason FIELD_DIRS is
 * duplicated above: model.ts doesn't export it. Logged under the
 * existing "fragment" rule label since it is, deliberately, the exact
 * same visible consequence under a new real cause, not a new category
 * of its own; `field.starved` is where this lab tracks the cause
 * separately (see header comment). */
function logStarvation(state: State, field: ChemicalField, circleId: number, chordsLost: number): void {
  state.counts.fragment++;
  field.starved++;
  state.events.push({ tick: state.tick, circle: circleId, rule: "fragment", text: `starved (unmet metabolic upkeep); ${chordsLost} chords shed and all bonds released` });
  if (state.events.length > 200) state.events.shift();
}

/**
 * The real consequence of unmet upkeep: every chord this circle had
 * grown is shed back to its own reserve (material is conserved, same
 * as model.ts's own `fragment` rule), its graph goes empty, its
 * integrity resets to full, every bond naming it is released, and its
 * energy is clamped to exactly 0 -- with the clamped (negative)
 * remainder absorbed into `state.heat` rather than silently vanishing
 * or silently manufacturing energy, so the closed-ledger check stays
 * exact through a starvation event too, not just through ordinary
 * upkeep.
 */
function starve(state: State, field: ChemicalField, circle: Circle): void {
  const chordsLost = edgeCount(circle.graph);
  circle.reserve += chordsLost;
  circle.graph = emptyGraph();
  circle.integrity = MAX_INTEGRITY;
  if (circle.energy < 0) { state.heat += circle.energy; circle.energy = 0; }
  // Bootstrap, added after actually running this lab and measuring what
  // happened without it: a circle that just lost every chord, including
  // any receptor, can never earn energy again under this lab's own rules
  // (field access requires an already-grown receptor chord; growing any
  // chord back, model.ts's own real `grow` rule or the operator `mutate`,
  // costs GROW_COST -- more energy than a just-starved circle has). With
  // state.rate left at 0 (the field is this lab's only other income),
  // that is a real, measured, permanent dead end, not a pressure a
  // circle can act against -- the entire starting population hit it
  // within about 20 ticks in every run tried. This pulls GROW_COST back
  // out of state.heat (not fabricated: the same closed pool spend() and
  // the clamp just above both pay into, transferred back rather than
  // created, so energy(s) stays exactly closed) and credits it to the
  // circle, giving it exactly one real shot at regrowing some chord --
  // construction is still gated and still left to real chance, nothing
  // here grows a receptor chord directly or guarantees survival.
  const bootstrap = Math.min(GROW_COST, Math.max(0, state.heat));
  circle.energy += bootstrap;
  state.heat -= bootstrap;
  state.bonds = state.bonds.filter((b) => b.a !== circle.id && b.b !== circle.id);
  logStarvation(state, field, circle.id, chordsLost);
}

/** Energy level at which a circle has enough of a sustained surplus,
 * beyond its own ongoing upkeep, to bud off a new circle. MUST stay
 * above INITIAL_ENERGY (model.ts's own starting energy per circle, 6)
 * -- a threshold at or below that would trigger on the population's
 * own starting deposit (which only ever drains, one tick of upkeep
 * already brings a fresh circle to 5.7) rather than on anything
 * actually earned, which is a different mechanic entirely (a one-time
 * initial thinning, not a reward for play) and not what was asked for.
 *
 * At UPTAKE_RATE's original value (0.5), actually running this lab
 * for 100,000 ticks found the real ceiling from genuine, ongoing
 * field exploitation alone (excluding the first ~50 ticks' initial-
 * deposit transient) was only ~2.6 -- far below 6, meaning no value
 * here could be both a real reward and safely above the initial-
 * deposit floor. Raising UPTAKE_RATE to 1.5 (see its own comment) was
 * the fix, not lowering this threshold into fluke territory. Verified
 * at that corrected UPTAKE_RATE, with this threshold left at 12:
 * genuine, earned divisions do occur, confirmed by running the actual
 * lab for 100,000 ticks across 3 seeds -- 3, 5 and 9 real divisions
 * respectively, nearly all within the first ~10,000 ticks and then a
 * stable plateau (no further divisions once empty neighboring cells
 * and well-stocked field cells both grow scarce near the settled
 * population), population growing from the starting 24 to 27, 29 and
 * 33. Division is real, rare, earned, and self-limiting -- not
 * guaranteed every run, not dead code, not a fluke of starting
 * conditions. */
export const DIVISION_THRESHOLD = 12;

/**
 * The reward side of this module's natural limits (see header
 * comment): a circle at or above DIVISION_THRESHOLD energy buds off a
 * new circle onto an adjacent empty lattice cell, if one exists this
 * tick. Energy and reserve are each split exactly in half between
 * parent and child -- nothing created or destroyed, so model.ts's own
 * energy()/material() ledgers stay closed through a division exactly
 * as they do through upkeep and starvation. A circle with no empty
 * neighboring cell this tick keeps its surplus and can try again next
 * tick; division is never forced onto an occupied cell.
 *
 * CHORD INHERITANCE: the child used to start with a completely empty
 * chord graph, inheriting a stake but no structure -- same as a
 * freshly `create()`-d circle except costed from its parent instead of
 * free. Four independent levers (UPTAKE_RATE, INITIAL_CONCENTRATION_MAX,
 * AREA_RADIUS, DIVISION_THRESHOLD -- see docs/ARCHITECTURE.md) were each
 * scanned across a wide range chasing deeper multi-generational lineages;
 * all four changed total division count substantially but none pushed
 * max observed generation depth past 4. The common thread: every child,
 * at every generation, restarted from the same empty graph regardless of
 * how generously the rest of the economy was tuned -- the ceiling was
 * this rule, not any constant. Fixed by having the child inherit one
 * chord from its parent's graph instead: a receptor-pair chord if the
 * parent holds one (the most useful thing to inherit, letting the child
 * feed immediately rather than wait on a lucky `grow` roll), otherwise
 * any chord it holds, otherwise none if the parent has none. The parent
 * gives the chord up (`setEdge(..., false)` on the parent, `true` on the
 * child) rather than the child getting a free copy, so model.ts's own
 * material() ledger (reserve + edgeCount, see model.ts's `grow`/`prune`)
 * stays exactly closed through this too -- the chord moves, it is never
 * duplicated or fabricated. Verified by scanning with/without this change
 * at the already-settled INITIAL_CONCENTRATION_MAX=30: without it, max
 * depth 4 (324 divisions); with it, max depth 8 (424 divisions) across an
 * 8-seed x 100,000-tick sample -- and confirmed this only matters once
 * there is enough chemical to make use of an inherited chord: at the
 * original INITIAL_CONCENTRATION_MAX=10, chord inheritance alone still
 * capped at depth 2, same as always. The two fixes are complementary,
 * not redundant.
 *
 * MINIMUM VIABLE RESERVE: found by actually checking whether division's
 * own children ever go on to divide themselves (see docs/ARCHITECTURE.md).
 * A plain `Math.floor(reserve / 2)` split rounds a parent reserve of 0
 * or 1 down to a child reserve of exactly 0 -- and model.ts's own real
 * `grow` rule requires `reserve >= 1`, so such a child could never grow
 * any chord, ever, ruling out multi-generational division for roughly
 * half of all children before they even had a chance (measured: 38 of
 * 84 children across 15 real runs). When the parent has at least 1
 * reserve to give, the child is now guaranteed exactly 1 rather than
 * whatever the floor rounds down to -- still paid for by the parent
 * (never fabricated, so material() stays exactly closed), just not
 * rounded away to nothing. A parent with 0 reserve of its own still has
 * nothing to give; that remaining edge case is real and left as is
 * rather than manufacturing reserve from nowhere.
 *
 * Logged under the existing "grow" rule label, the same precedent
 * starve() sets by reusing "fragment": this is new growth in the
 * population sense, not a new rule category of its own. `field.divided`
 * is where this lab tracks the cause separately from model.ts's own
 * real chord-growth events, which also increment state.counts.grow.
 */
/** Picks one chord to hand down from a parent's graph: a receptor-pair
 * chord if it holds one (checked in RECEPTOR_PAIRS order, so a parent
 * with more than one is arbitrary-but-deterministic about which), else
 * any chord it holds, else null if it holds none. See CHORD INHERITANCE
 * above. */
function pickHeritableChord(graph: Graph): readonly [number, number] | null {
  for (const pair of RECEPTOR_PAIRS) if (hasEdge(graph, pair[0], pair[1])) return pair;
  for (let a = 0; a < SITES; a++) for (let b = a + 1; b < SITES; b++) if (hasEdge(graph, a, b)) return [a, b];
  return null;
}

export function attemptDivision(state: State, field: ChemicalField): void {
  const occupied = new Set(state.circles.map((c) => cellKey(c.q, c.r)));
  for (const circle of [...state.circles]) {
    if (circle.energy < DIVISION_THRESHOLD) continue;
    let spot: readonly [number, number] | undefined;
    for (const [dq, dr] of FIELD_DIRS) {
      const q = circle.q + dq, r = circle.r + dr;
      if (!inArea(q, r) || occupied.has(cellKey(q, r))) continue;
      spot = [q, r];
      break;
    }
    if (!spot) continue;
    const [q, r] = spot;
    const energyShare = circle.energy / 2;
    let reserveShare = Math.floor(circle.reserve / 2);
    if (reserveShare === 0 && circle.reserve >= 1) reserveShare = 1; // guarantee a real chance to grow, paid by the parent -- see comment above
    circle.energy -= energyShare;
    circle.reserve -= reserveShare;
    const childGraph = emptyGraph();
    const heritableChord = pickHeritableChord(circle.graph);
    if (heritableChord) {
      setEdge(circle.graph, heritableChord[0], heritableChord[1], false); // parent gives it up -- the chord moves, material() stays closed
      setEdge(childGraph, heritableChord[0], heritableChord[1], true);
    }
    const child: Circle = { id: state.nextId++, q, r, rot: 0, graph: childGraph, energy: energyShare, integrity: MAX_INTEGRITY, reserve: reserveShare };
    state.circles.push(child);
    occupied.add(cellKey(q, r));
    field.divided++;
    state.counts.grow++;
    state.events.push({ tick: state.tick, circle: circle.id, rule: "grow", text: `divided: budded circle ${child.id} with ${energyShare.toFixed(2)} energy and ${reserveShare} reserve` });
    if (state.events.length > 200) state.events.shift();
  }
}
