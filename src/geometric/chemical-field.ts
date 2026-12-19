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
 * adjacent cells only (never created or destroyed); the one and only
 * sink is `exploitField`, which debits a cell by exactly the amount it
 * credits to a circle's energy and to `field.totalAbsorbed`. So
 * `totalField(field) + field.totalAbsorbed` (summed per species) is
 * exactly conserved from the field's initial seeding onward, up to
 * floating-point rounding -- tested directly in chemical-field.test.ts.
 */

import { SITES, cellKey, hasEdge, inArea, type State } from "./model";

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
export const UPTAKE_RATE = 0.5; // max units a single circle can draw from its own cell, per species, per tick
export const INITIAL_CONCENTRATION_MAX = 10; // upper bound (exclusive) of each cell's real initial seeded concentration per species

export type ChemicalField = {
  readonly seed: number;
  rng: number;
  tick: number;
  /** cellKey(q, r) -> concentration per species, length NUM_SPECIES. Only cells within inArea exist as keys. */
  readonly cells: Map<number, number[]>;
  /** Running per-species total ever absorbed by any circle -- the other half of this module's conservation invariant. */
  readonly totalAbsorbed: number[];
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
  const field: ChemicalField = { seed: seed >>> 0, rng: (seed >>> 0) || 1, tick: 0, cells: new Map(), totalAbsorbed: new Array(NUM_SPECIES).fill(0) };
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
