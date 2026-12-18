/**
 * Organism metabolism: a real, finite energy reserve per organism, drawn
 * from the same real "energy" field channel every System-A sustenance
 * drive already reads (luca.ts's SYSTEM_A_CHANNELS) -- not an invented
 * abstract resource. An organism that can't draw enough locally-
 * available energy to cover its own real metabolic upkeep genuinely
 * starves: its reserve falls to zero and it dies, recorded (not erased)
 * in the population history so population turnover is inspectable.
 *
 * This requires something nothing in this project has needed before:
 * an organism's identity has to persist ACROSS persistence-check
 * windows, not just within one. That's a real problem, because glob ids
 * (IndividuatedGlob.id) are re-enumerated from scratch every single
 * call to individuateChannels (ias/index.ts's summarizeGlob numbers
 * regions 0..n in whatever order findGlobRegions returns them that
 * call) -- last window's id 3 and this window's id 3 are, in general,
 * two unrelated niches. So a TrackedOrganism below carries its own
 * last-known real aggregate position (x, y) and size, and
 * `matchOrganisms` re-identifies "the same" organism between windows by
 * nearest aggregate centroid within a real distance threshold (reusing
 * ENCOUNTER_RADII_MULTIPLIER, the same "plausibly the same/related
 * entity" scale drives.ts's closeness-scaled social and
 * findSexualReproductionCandidates already use) -- not glob-id
 * continuity, which doesn't exist.
 *
 * Two separate real per-tick mechanisms, matching what was actually
 * asked for:
 *
 *  1. METABOLISM (starvation): each matched, still-alive organism
 *     samples the real local "energy" channel value at each of its own
 *     members' positions (size-weighted, same averaging convention
 *     computeSustenance already uses), draws a bounded amount of it
 *     into its own reserve, and genuinely DEPLETES the live field by
 *     that same amount (floored at 0 so the field itself never goes
 *     negative) -- organisms sharing one region of the field are
 *     competing for one real, finite resource, not independently
 *     sampling an unlimited one. Reserve also pays a flat per-tick
 *     upkeep cost proportional to the organism's own size. If the net
 *     result is <= 0, the organism dies of starvation.
 *
 *  2. SENESCENCE (natural decay): independent of food availability, an
 *     organism's own age drains a small real amount directly out of its
 *     own sustaining channels (SYSTEM_A/B_CHANNELS, same per-member
 *     core-system split luca.ts/drives.ts already use) at each member's
 *     own position -- a real, structural cost of persisting that an
 *     organism cannot out-eat, so the EFFECT shows up honestly in that
 *     region's own measured stability/size the next time
 *     individuateChannels runs over it, exactly like any other real
 *     perturbation to these fields (e.g. stepAWithInterference's own
 *     feed modulation), not a separate cosmetic "age" label bolted onto
 *     the UI.
 *
 * All of the numeric rates below (ENERGY_UPTAKE_RATE,
 * METABOLIC_COST_PER_SIZE, ENERGY_CAPACITY_PER_SIZE,
 * BIRTH_ENERGY_FRACTION, SENESCENCE_DRAIN_PER_AGE) are stated, invented
 * free parameters -- this project has no real measured metabolic rate
 * to derive them from, the same situation materials.ts's own
 * representative/approximate boiling points were already in. They are
 * deliberately simple, not tuned against any target outcome, and are
 * each documented at its own definition below.
 *
 * Stated limitation: an organism that goes UNMATCHED this window (no
 * current-window organism found near its last known position) is left
 * frozen -- carried forward unchanged, neither aging nor metabolizing
 * -- rather than guessed to have died, merged, or split. Which of those
 * actually happened is genuinely ambiguous from a single missed match,
 * and inventing a "lost" death cause would be fabricating a mechanic
 * with no real basis. The only real death this module adds is
 * starvation, which only ever happens to an organism this step actually
 * re-identified.
 */

import type { FieldChannelName } from "@core/types";
import { SYSTEM_A_CHANNELS, SYSTEM_B_CHANNELS } from "./luca";
import type { LecaCandidateNiche } from "./leca";
import { ENCOUNTER_RADII_MULTIPLIER, aggregateCentroid, type Organism, type ProximityField } from "./sexual-reproduction";

/** Fraction of an organism's own size-weighted local "energy" channel
 * reading it can draw into its reserve per tick. Small on purpose: this
 * is a per-tick rate applied every real simulation tick an organism is
 * tracked through (see stepMetabolism's `ticksElapsed`), not a one-shot
 * amount.
 * Calibrated loosely against this project's own real Gray-Scott v
 * channel, whose settled values typically sit well under 1 (reaction-
 * diffusion.ts's own initial seeding uses v=0.25) -- at a representative
 * local reading around 0.2, over one full PERSISTENCE_CHECK_STEPS
 * (500-tick) window, this rate draws a small but non-trivial fraction
 * of a size-4 organism's own starting reserve (see
 * ENERGY_CAPACITY_PER_SIZE/BIRTH_ENERGY_FRACTION below). Not tuned
 * against any specific target survival rate -- a stated, order-of-
 * magnitude choice, not a precise calibration. */
export const ENERGY_UPTAKE_RATE = 0.002;

/** Flat upkeep cost per unit size per tick, paid regardless of uptake
 * -- an organism that finds zero local energy still spends this each
 * tick and runs its reserve down. Chosen (see ENERGY_UPTAKE_RATE's own
 * comment) so that one full persistence-check window's upkeep is a
 * small fraction of a newly-born organism's starting reserve -- an
 * organism with zero local energy survives several windows before
 * starving, rather than dying the instant it's detected or never dying
 * at all. */
export const METABOLIC_COST_PER_SIZE = 0.0001;

/** Max storable reserve, proportional to the organism's own current
 * size -- a bigger organism can store more, but also (per
 * METABOLIC_COST_PER_SIZE) costs more to maintain; recomputed every
 * step from the organism's current totalSize, not fixed at birth, so
 * capacity tracks a growing or shrinking organism honestly. */
export const ENERGY_CAPACITY_PER_SIZE = 2;

/** A newly first-detected organism's starting reserve, as a fraction of
 * its own capacity -- this project has no way to know a just-detected
 * organism's real prior history, so it starts neither full (which would
 * make it unrealistically well-provisioned the instant it's noticed)
 * nor empty (which would make first detection itself close to a death
 * sentence); half capacity is a stated, deliberately neutral choice. */
export const BIRTH_ENERGY_FRACTION = 0.5;

/** Per-tick fractional drain applied to an organism's own sustaining
 * channels at each member's position, scaled by the organism's own age
 * in ticks (so a just-born organism has essentially no senescence
 * drain yet, and it grows the longer the organism persists). Chosen so
 * a young organism's drain is negligible against typical channel
 * magnitudes (well under 1), growing to a visible, still-modest amount
 * only after it has persisted across many real persistence-check
 * windows -- a stated, order-of-magnitude choice like the rates above,
 * not a precise calibration. */
export const SENESCENCE_DRAIN_PER_AGE = 0.00000001;

/** Real distance scale used to decide whether a current-window organism
 * is "the same" one as a previously-tracked organism -- reuses
 * ENCOUNTER_RADII_MULTIPLIER rather than inventing a second threshold
 * for the same kind of judgment (see this module's own header
 * comment). */
export const MATCH_RADIUS_MULTIPLIER = ENCOUNTER_RADII_MULTIPLIER;

export type CauseOfDeath = "starvation";

export interface TrackedOrganism {
  readonly id: number;
  /** This window's own member glob ids -- re-set every step from
   * whichever current-window Organism this tracked individual matched
   * (or, for an unmatched/frozen organism, left as they were last
   * seen). Glob ids are re-enumerated fresh every persistence-check
   * window, so these are only ever meaningful against the SAME
   * window's `globs`/`lecaCandidates` this step was called with --
   * never resolved against a different window. */
  readonly memberGlobIds: readonly number[];
  /** This organism's own last-known real aggregate position/size (see
   * aggregateCentroid) -- the actual carrier of continuity across
   * windows, since memberGlobIds above cannot be. */
  readonly x: number;
  readonly y: number;
  readonly totalSize: number;
  readonly energy: number;
  readonly energyCapacity: number;
  /** Ticks this organism has been tracked as alive, accumulated only
   * on steps where it was actually matched (see this module's header
   * comment on frozen/unmatched organisms). */
  readonly age: number;
  readonly alive: boolean;
  readonly causeOfDeath?: CauseOfDeath;
  readonly diedAtTick?: number;
}

export interface Population {
  readonly organisms: readonly TrackedOrganism[];
  readonly nextId: number;
}

export const EMPTY_POPULATION: Population = { organisms: [], nextId: 0 };

/** Real local energy fraction remaining, 0 (dead or empty) .. 1 (full
 * reserve) -- the honest basis for "how hungry is this organism right
 * now," used by `hungerMultiplier` below. */
function energyFraction(organism: TrackedOrganism): number {
  if (organism.energyCapacity <= 0) return 1;
  return Math.max(0, Math.min(1, organism.energy / organism.energyCapacity));
}

/**
 * How much more urgently a starving organism should act, for
 * drives.ts's `DriveOptions.hungerMultiplier` to scale an organism's
 * net drive by. Linear in how empty the reserve is: 1x at full reserve
 * (today's unchanged drive magnitude) up to 2x at zero reserve -- a
 * stated, invented scale (this project has no real data relating
 * hunger to behavioral urgency), chosen simple and bounded rather than
 * unbounded, so a starving organism searches harder without the
 * multiplier itself blowing up as energy approaches zero.
 * Only meaningful for an organism that is still alive; a dead
 * organism's drive is never computed by any real caller, so this is
 * not guarded against being called on one.
 */
export function hungerMultiplier(organism: TrackedOrganism): number {
  return 1 + (1 - energyFraction(organism));
}

/** Toroidal central-difference-free point sample (plain nearest-cell
 * lookup) of one channel at (x, y) -- same rounding/modulo convention
 * drives.ts's channelGradient uses for its own neighbor lookups, just
 * reading the cell itself rather than its neighbors. */
function channelValueAt(channel: Float64Array, resolution: number, height: number, x: number, y: number): number {
  const cx = ((Math.round(x) % resolution) + resolution) % resolution;
  const cy = ((Math.round(y) % height) + height) % height;
  return channel[cy * resolution + cx] ?? 0;
}

function cellIndex(resolution: number, height: number, x: number, y: number): number {
  const cx = ((Math.round(x) % resolution) + resolution) % resolution;
  const cy = ((Math.round(y) % height) + height) % height;
  return cy * resolution + cx;
}

interface Geom {
  readonly x: number;
  readonly y: number;
  readonly totalSize: number;
}

function matchThreshold(a: Geom, b: Geom): number {
  const radiusA = Math.sqrt(a.totalSize / Math.PI);
  const radiusB = Math.sqrt(b.totalSize / Math.PI);
  return (radiusA + radiusB) * MATCH_RADIUS_MULTIPLIER;
}

/** Plain (non-toroidal) distance -- matching is a local, same-window
 * continuity check between an organism's last position and its
 * plausible current one, not a global proximity search, so the
 * simpler straight-line distance is the honest measure here (toroidal
 * wraparound would let an organism "match" something on the opposite
 * edge of the grid, which is never what a real step-to-step move looks
 * like). */
function distance(a: Geom, b: Geom): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Greedily matches this window's freshly-grouped organisms against the
 * previously-tracked, still-alive population by nearest aggregate
 * centroid, closest pairs first, each side consumed at most once. Not
 * a global optimum (that would need real assignment-problem solving
 * this project has no existing machinery for and no evidence it would
 * behave differently in practice) -- a stated, simple greedy choice.
 */
function matchOrganisms(
  previous: readonly TrackedOrganism[],
  current: readonly { organism: Organism; geom: Geom }[],
): { matched: Map<number, number>; unmatchedPrev: Set<number>; unmatchedCurrent: Set<number> } {
  const pairs: { prevIndex: number; curIndex: number; dist: number }[] = [];
  for (let p = 0; p < previous.length; p++) {
    for (let c = 0; c < current.length; c++) {
      const dist = distance(previous[p]!, current[c]!.geom);
      if (dist <= matchThreshold(previous[p]!, current[c]!.geom)) {
        pairs.push({ prevIndex: p, curIndex: c, dist });
      }
    }
  }
  pairs.sort((a, b) => a.dist - b.dist);

  const matched = new Map<number, number>(); // prevIndex -> curIndex
  const usedPrev = new Set<number>();
  const usedCurrent = new Set<number>();
  for (const pair of pairs) {
    if (usedPrev.has(pair.prevIndex) || usedCurrent.has(pair.curIndex)) continue;
    matched.set(pair.prevIndex, pair.curIndex);
    usedPrev.add(pair.prevIndex);
    usedCurrent.add(pair.curIndex);
  }

  const unmatchedPrev = new Set<number>();
  for (let p = 0; p < previous.length; p++) if (!usedPrev.has(p)) unmatchedPrev.add(p);
  const unmatchedCurrent = new Set<number>();
  for (let c = 0; c < current.length; c++) if (!usedCurrent.has(c)) unmatchedCurrent.add(c);

  return { matched, unmatchedPrev, unmatchedCurrent };
}

export interface MetabolismField extends ProximityField {
  /** Mutated in place: real metabolic draw and senescence drain both
   * genuinely deplete these live channels, the same way any other real
   * perturbation to this project's fields works. Callers that need the
   * pre-metabolism channels for anything else must clone first. */
  readonly channels: Record<FieldChannelName, Float64Array>;
}

/**
 * Advances the tracked population by one metabolism step, covering
 * `ticksElapsed` real simulation ticks since the last call (so rates
 * above apply at a consistent per-tick cadence however often this is
 * actually called -- see stepDeepDiveSimulation, which only calls this
 * once per persistence-check window, not every single tick).
 *
 * `currentOrganisms` is this window's freshly-grouped
 * groupIntoOrganisms(field, lecaCandidates) output (any size, including
 * solo niches -- a lone cell metabolizes too; computeDrive's own >= 2
 * members requirement is a separate, later concern for whoever reads
 * `hungerMultiplier` back out, not something metabolism itself cares
 * about).
 */
export function stepMetabolism(
  population: Population,
  currentOrganisms: readonly Organism[],
  field: MetabolismField,
  lecaCandidates: readonly LecaCandidateNiche[],
  tick: number,
  ticksElapsed: number,
): Population {
  const resolution = field.resolution;
  const height = field.height ?? resolution;
  const globById = new Map(field.globs.map((g) => [g.id, g]));
  const lecaByGlobId = new Map(lecaCandidates.map((c) => [c.globId, c]));

  const currentGeoms = currentOrganisms.map((organism) => ({
    organism,
    geom: aggregateCentroid(organism.memberGlobIds, globById),
  }));

  const aliveTracked = population.organisms.filter((o) => o.alive);
  const deadTracked = population.organisms.filter((o) => !o.alive);

  const { matched, unmatchedPrev, unmatchedCurrent } = matchOrganisms(aliveTracked, currentGeoms);

  const updated: TrackedOrganism[] = [];
  let nextId = population.nextId;

  for (let p = 0; p < aliveTracked.length; p++) {
    const prevOrganism = aliveTracked[p]!;
    const curIndex = matched.get(p);
    if (curIndex === undefined) {
      // Unmatched: frozen, per this module's stated limitation -- see
      // header comment.
      updated.push(prevOrganism);
      continue;
    }
    const { organism, geom } = currentGeoms[curIndex]!;
    const energyCapacity = ENERGY_CAPACITY_PER_SIZE * geom.totalSize;

    // Real local energy draw, size-weighted across this organism's own
    // current members -- same averaging convention computeSustenance
    // (drives.ts) already uses.
    let availableDensity = 0;
    const energyChannel = field.channels.energy;
    for (const globId of organism.memberGlobIds) {
      const glob = globById.get(globId);
      if (!glob) continue;
      const value = channelValueAt(energyChannel, resolution, height, glob.centroidX, glob.centroidY);
      availableDensity += value * (glob.size / geom.totalSize);
    }
    const headroom = Math.max(0, energyCapacity - prevOrganism.energy);
    const desiredUptake = Math.max(0, availableDensity) * ENERGY_UPTAKE_RATE * geom.totalSize * ticksElapsed;
    const uptake = Math.min(desiredUptake, headroom);

    // Genuinely deplete the live field by what was drawn, split across
    // members in proportion to their own share of the organism's size
    // -- floored at 0 so a cell already near-empty just caps out
    // rather than going negative (a small, stated non-conservation at
    // that floor, same discipline as the rest of this project's
    // approximations).
    if (uptake > 0) {
      for (const globId of organism.memberGlobIds) {
        const glob = globById.get(globId);
        if (!glob) continue;
        const share = uptake * (glob.size / geom.totalSize);
        const idx = cellIndex(resolution, height, glob.centroidX, glob.centroidY);
        energyChannel[idx] = Math.max(0, energyChannel[idx]! - share);
      }
    }

    const cost = METABOLIC_COST_PER_SIZE * geom.totalSize * ticksElapsed;
    const newAge = prevOrganism.age + ticksElapsed;

    // Senescence: a real, direct drain on this organism's OWN
    // sustaining channels, independent of whether it found food this
    // step -- see this module's header comment.
    const drain = SENESCENCE_DRAIN_PER_AGE * newAge * ticksElapsed;
    if (drain > 0) {
      for (const globId of organism.memberGlobIds) {
        const leca = lecaByGlobId.get(globId);
        const glob = globById.get(globId);
        if (!leca || !glob) continue;
        const ownChannels = leca.coreSystem === "A" ? SYSTEM_A_CHANNELS : SYSTEM_B_CHANNELS;
        const idx = cellIndex(resolution, height, glob.centroidX, glob.centroidY);
        for (const channelName of ownChannels) {
          const channel = field.channels[channelName];
          channel[idx] = Math.max(0, channel[idx]! - drain);
        }
      }
    }

    const newEnergy = Math.max(0, Math.min(energyCapacity, prevOrganism.energy + uptake - cost));
    const starved = newEnergy <= 0;

    updated.push({
      id: prevOrganism.id,
      memberGlobIds: organism.memberGlobIds,
      x: geom.x,
      y: geom.y,
      totalSize: geom.totalSize,
      energy: newEnergy,
      energyCapacity,
      age: newAge,
      alive: !starved,
      ...(starved ? { causeOfDeath: "starvation" as const, diedAtTick: tick } : {}),
    });
  }

  for (const curIndex of unmatchedCurrent) {
    const { organism, geom } = currentGeoms[curIndex]!;
    const energyCapacity = ENERGY_CAPACITY_PER_SIZE * geom.totalSize;
    updated.push({
      id: nextId++,
      memberGlobIds: organism.memberGlobIds,
      x: geom.x,
      y: geom.y,
      totalSize: geom.totalSize,
      energy: energyCapacity * BIRTH_ENERGY_FRACTION,
      energyCapacity,
      age: 0,
      alive: true,
    });
  }
  // unmatchedPrev's organisms are already pushed above (frozen) inside
  // the aliveTracked loop -- nothing further to do for them here.
  void unmatchedPrev;

  return { organisms: [...updated, ...deadTracked], nextId };
}
