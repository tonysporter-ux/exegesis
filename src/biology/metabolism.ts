/**
 * Organism metabolism: a real, finite energy reserve per organism, with
 * three genuinely different ways to fill it (and two ways to lose it),
 * so different real strategies can actually pay off differently rather
 * than every organism being judged by one universal currency.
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
 * Three ways to gain energy, each a real, independently-grounded
 * exploit of the environment, not three names for the same number:
 *
 *  1. FIELD UPTAKE -- draws from each member's OWN real sustaining
 *     channels (SYSTEM_A_CHANNELS -- density+energy -- or
 *     SYSTEM_B_CHANNELS -- cohesion+volatility -- per that member's own
 *     coreSystem, the exact per-member split computeSustenance
 *     (drives.ts) already uses), genuinely DEPLETING those live
 *     channels at that member's own position (floored at 0). A System-A
 *     organism and a System-B organism are drawing on two actually
 *     different, independently-finite real resources -- not forced onto
 *     one shared "energy" channel regardless of their own biology (an
 *     earlier version of this module did exactly that; this is a
 *     correction, not just an addition -- see docs/ARCHITECTURE.md).
 *
 *  2. LIGHT UPTAKE -- fully opt-in (absent `options.light` = zero
 *     behavior change), reusing cosmos/index.ts's real insolationAt
 *     exactly as drives.ts's own light drive component already does.
 *     Only members with a defined `lightMetabolism` (leca.ts)
 *     contribute. Unlike field uptake, light is never depleted by being
 *     used -- insolationAt is a pure function of position/time, not a
 *     stateful, competable channel in this project's model, so a
 *     photosynthesizing organism's gain here costs no other organism
 *     anything. Stated explicitly: this makes light a strictly better
 *     deal than field uptake wherever it's available at all, which is a
 *     real, intentional asymmetry (a photosynthetic strategy SHOULD be
 *     more reliable than competing for a depletable resource), not an
 *     oversight.
 *
 *  3. PREDATION -- a larger organism in real encounter range
 *     (ENCOUNTER_RADII_MULTIPLIER, same threshold as #1 above and as
 *     sexual-reproduction.ts's own candidacy check) of a smaller one can
 *     draw directly from that smaller organism's own reserve -- a real,
 *     perfectly conservative transfer between two tracked organisms
 *     (what the predator gains is exactly what the prey loses), not
 *     sourced from the field at all. "Larger" reuses the exact same
 *     size-asymmetry rule reproduction.ts's winner/loser convention and
 *     drives.ts's social component already use (`otherSize > mySize`,
 *     no extra margin invented). A prey organism driven to zero energy
 *     this way dies with `causeOfDeath: "predation"`, distinct from
 *     starvation, so population history can tell the two apart.
 *
 * Two ways to lose energy:
 *
 *  - METABOLIC COST -- a flat per-tick upkeep proportional to the
 *    organism's own size, paid regardless of uptake. Reserve hitting
 *    zero from cost (and predation, if any) alone is starvation.
 *
 *  - SENESCENCE -- independent of food availability, an organism's own
 *    age drains a small real amount directly out of its own sustaining
 *    channels at each member's own position -- a real, structural cost
 *    of persisting that an organism cannot out-eat, so the EFFECT shows
 *    up honestly in that region's own measured stability/size the next
 *    time individuateChannels runs over it, exactly like any other real
 *    perturbation to these fields (e.g. stepAWithInterference's own
 *    feed modulation), not a separate cosmetic "age" label bolted onto
 *    the UI. This never kills on its own (it drains the FIELD, not the
 *    reserve directly) -- it erodes the very channels field uptake
 *    depends on, so its lethality is indirect: a senescent region
 *    gradually becomes a worse place to feed.
 *
 * All of the numeric rates below are stated, invented free parameters
 * -- this project has no real measured metabolic/predation/photosynthetic
 * rate to derive them from, the same situation materials.ts's own
 * representative/approximate boiling points were already in. They are
 * deliberately simple, not tuned against any target outcome, and are
 * each documented at its own definition below.
 *
 * Stated limitations:
 *  - An organism that goes UNMATCHED this window is left frozen --
 *    carried forward unchanged, neither aging, metabolizing, nor
 *    exposed to predation -- rather than guessed to have died, merged,
 *    or split (see matchOrganisms's own comment).
 *  - A newly-detected (first-window) organism does not yet participate
 *    in predation, as either predator or prey, this same step -- only
 *    already-tracked, matched organisms do. This keeps birth simple
 *    (no risk/opportunity before an organism has even been confirmed
 *    once) rather than a silently more complex first-step rule.
 *  - Predation among more than two predators sharing one prey in the
 *    same step is resolved by processing pairs in a stated, simple
 *    order (closest pair first) rather than splitting the prey's loss
 *    proportionally among simultaneous predators -- a sequential, not
 *    simultaneous, resolution rule.
 */

import type { FieldChannelName, IndividuatedGlob } from "@core/types";
import { SYSTEM_A_CHANNELS, SYSTEM_B_CHANNELS } from "./luca";
import type { LecaCandidateNiche } from "./leca";
import { insolationAt, type InsolationOptions } from "@cosmos/index";
import { ENCOUNTER_RADII_MULTIPLIER, aggregateCentroid, type Organism, type ProximityField } from "./sexual-reproduction";

/** Fraction of a member's own size-weighted local sustaining-channel
 * reading it can draw into its organism's reserve per tick. Small on
 * purpose: this is a per-tick rate applied every real simulation tick
 * an organism is tracked through (see stepMetabolism's `ticksElapsed`).
 * Calibrated loosely against this project's own real Gray-Scott u/v
 * channel magnitudes, which typically sit well under 1 (reaction-
 * diffusion.ts's own initial seeding uses u=0.5, v=0.25) -- at a
 * representative local reading around 0.2-0.5, over one full
 * PERSISTENCE_CHECK_STEPS (500-tick) window, this rate draws a small
 * but non-trivial fraction of a size-4 organism's own starting reserve
 * (see ENERGY_CAPACITY_PER_SIZE/BIRTH_ENERGY_FRACTION below). Not tuned
 * against any specific target survival rate -- a stated, order-of-
 * magnitude choice, not a precise calibration. */
export const ENERGY_UPTAKE_RATE = 0.002;

/** Same role as ENERGY_UPTAKE_RATE, for light uptake -- kept at the
 * same order of magnitude deliberately (insolationAt's own [0, ~1] range
 * and lightMetabolism's own [0, 1) range are comparable in scale to a
 * typical sustaining-channel reading), not re-tuned separately. */
export const LIGHT_ENERGY_RATE = 0.002;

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

/** How much energy one predator can draw from a prey's reserve, per
 * unit of the PREDATOR's own size, per tick -- an absolute drain
 * capacity, not a fraction of the prey's current reserve. This matters:
 * a rate proportional to the prey's own current energy can only ever
 * asymptotically approach zero (removing a fraction of a positive
 * number always leaves a smaller positive number), so it could never
 * actually be the thing that kills anything -- every death would
 * silently still be attributed to metabolism's own flat upkeep cost
 * crossing zero, with predation only ever softening a survivor's
 * reserve. An absolute capacity, scaled by the predator's own size and
 * real elapsed ticks (same ticksElapsed convention as every other rate
 * here), can genuinely exceed and fully drain a smaller prey's reserve
 * within one window -- a real kill, not just an asymptotic nibble. Set
 * at the same order of magnitude as ENERGY_UPTAKE_RATE: a predator
 * roughly twice a typical prey's size can fully drain a typically-
 * sized prey's reserve within one persistence-check window. */
export const PREDATION_RATE = 0.002;

/** Real distance scale used both to decide whether a current-window
 * organism is "the same" one as a previously-tracked organism, and
 * whether two distinct tracked organisms are close enough for predation
 * to be possible between them -- reuses ENCOUNTER_RADII_MULTIPLIER
 * rather than inventing a second or third threshold for the same kind
 * of "plausibly interacting" judgment (see this module's own header
 * comment). */
export const MATCH_RADIUS_MULTIPLIER = ENCOUNTER_RADII_MULTIPLIER;

export type CauseOfDeath = "starvation" | "predation";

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
  /** Set only by @biology/lineage's stepLineage, never by this module
   * -- the two tracked ancestor ids a real reproduction event (see
   * @biology/reproduction's produceOffspring) actually founded this
   * organism from, or undefined for a root (this project never
   * recorded a real reproduction event producing it -- either it
   * appeared before lineage tracking applied at this world's current
   * rung, or it's an ordinary first detection with no claimed pending
   * seed nearby). This module always leaves it undefined on every
   * entry it creates or carries forward; see stepLineage's own doc
   * comment for where it's actually assigned. */
  readonly parentIds?: readonly [number, number];
  /** Set only by @biology/lineage, same convention as parentIds -- 0
   * for a root organism, otherwise 1 + the larger of its two parents'
   * own generation at the moment of birth. This module always leaves
   * it at its default (0) on every entry it creates or carries
   * forward. */
  readonly generation: number;
  /** Set only by @biology/lineage, same convention as parentIds/
   * generation -- a real, PERSISTED genetic marker, deliberately never
   * re-derived from the live field each window the way `coreSystem`
   * is. A root organism gets one real, deterministic value (hashed
   * from this world's own rootSeed and this organism's own stable id);
   * a claimed offspring gets the real, seed-reproducible value
   * `produceOffspring` actually computed for it at conception, copied
   * forward unchanged afterward. See leca.ts's own doc comment on
   * `LecaCandidateNiche.compatibilityAllele`/`lightMetabolism` for why
   * a per-tick, globId-keyed value would be meaningless noise in this
   * project's live, continuously-reflowing field -- persisting it here
   * instead is the honest alternative. This module always leaves both
   * at their default (undefined) on every entry it creates or carries
   * forward; see @biology/lineage's stepLineage for where they're
   * actually assigned. */
  readonly compatibilityAllele?: number;
  readonly lightMetabolism?: number;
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

/** Plain nearest-cell lookup of one channel at (x, y) -- same
 * rounding/modulo convention drives.ts's channelGradient uses for its
 * own neighbor lookups, just reading the cell itself rather than its
 * neighbors. */
function channelValueAt(channel: Float64Array, resolution: number, height: number, x: number, y: number): number {
  const cx = ((Math.round(x) % resolution) + resolution) % resolution;
  const cy = ((Math.round(y) % height) + height) % height;
  return channel[cy * resolution + cx] ?? 0;
}

/** Exported for @biology/lineage, which needs to inject a real
 * perturbation into the live field at a reproduction seed location
 * using the exact same toroidal cell-indexing convention every other
 * direct field mutation in this module already uses (field uptake
 * depletion, senescence drain) -- not a second, separately-invented
 * indexing rule. */
export function cellIndex(resolution: number, height: number, x: number, y: number): number {
  const cx = ((Math.round(x) % resolution) + resolution) % resolution;
  const cy = ((Math.round(y) % height) + height) % height;
  return cy * resolution + cx;
}

export interface Geom {
  readonly x: number;
  readonly y: number;
  readonly totalSize: number;
}

/** Exported for @biology/lineage, which needs the exact same
 * "plausibly interacting" distance scale to decide whether two tracked
 * organisms are close enough to found a reproduction event, and
 * whether a freshly-detected organism is close enough to a pending
 * reproduction seed to be recognized as its realization -- rather than
 * inventing a second threshold for the same kind of judgment this
 * module already makes for matching and predation. */
export function proximityThreshold(a: Geom, b: Geom): number {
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
 * like). Predation reuses this same plain-distance convention for
 * consistency, rather than introducing toroidal wraparound only there.
 * Exported for @biology/lineage for the same reason. */
export function distance(a: Geom, b: Geom): number {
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
      if (dist <= proximityThreshold(previous[p]!, current[c]!.geom)) {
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

/** Opt-in light uptake, mirroring drives.ts's own DriveOptions.light:
 * absent by default (zero behavior change). */
export interface MetabolismOptions {
  readonly light?: InsolationOptions;
}

interface FieldUptakeResult {
  /** Total desired uptake across all members/channels, BEFORE the
   * capacity cap -- used to compute the shared scale-down factor
   * applied to both field and light uptake together. */
  readonly desired: number;
  /** Per-member, per-channel desired amounts (pre-scaling) -- applied
   * (scaled) to the live field only once the shared capacity cap is
   * known. */
  readonly perMember: readonly {
    readonly glob: IndividuatedGlob;
    readonly perChannel: Partial<Record<FieldChannelName, number>>;
  }[];
}

/** Each member draws on its OWN coreSystem's two real sustaining
 * channels (SYSTEM_A_CHANNELS or SYSTEM_B_CHANNELS), scaled by that
 * member's own size (not the organism's aggregate size) -- so a mixed
 * organism's members draw on genuinely different channels, each
 * depleted at that member's own position, matching computeSustenance's
 * own per-member convention (drives.ts) rather than one organism-wide
 * average. */
function computeFieldUptakeDesire(
  organism: Organism,
  globById: ReadonlyMap<number, IndividuatedGlob>,
  lecaByGlobId: ReadonlyMap<number, LecaCandidateNiche>,
  channels: Record<FieldChannelName, Float64Array>,
  resolution: number,
  height: number,
  ticksElapsed: number,
): FieldUptakeResult {
  let desired = 0;
  const perMember: { glob: IndividuatedGlob; perChannel: Partial<Record<FieldChannelName, number>> }[] = [];
  for (const globId of organism.memberGlobIds) {
    const glob = globById.get(globId);
    const leca = lecaByGlobId.get(globId);
    if (!glob || !leca) continue;
    const ownChannels = leca.coreSystem === "A" ? SYSTEM_A_CHANNELS : SYSTEM_B_CHANNELS;
    const perChannel: Partial<Record<FieldChannelName, number>> = {};
    for (const channelName of ownChannels) {
      const value = Math.max(0, channelValueAt(channels[channelName], resolution, height, glob.centroidX, glob.centroidY));
      const amount = value * ENERGY_UPTAKE_RATE * glob.size * ticksElapsed;
      perChannel[channelName] = amount;
      desired += amount;
    }
    perMember.push({ glob, perChannel });
  }
  return { desired, perMember };
}

/** Light uptake: only members with a defined lightMetabolism
 * contribute, scaled by their own lightMetabolism value -- same
 * "member with no value contributes exactly nothing" discipline as
 * drives.ts's own computeLight. Never depletes anything (see this
 * module's header comment). */
function computeLightUptakeDesire(
  organism: Organism,
  globById: ReadonlyMap<number, IndividuatedGlob>,
  lecaByGlobId: ReadonlyMap<number, LecaCandidateNiche>,
  resolution: number,
  light: InsolationOptions,
  ticksElapsed: number,
): number {
  let desired = 0;
  for (const globId of organism.memberGlobIds) {
    const glob = globById.get(globId);
    const leca = lecaByGlobId.get(globId);
    if (!glob || !leca || leca.lightMetabolism === undefined) continue;
    const insolation = insolationAt(glob.centroidX, 0, light);
    desired += Math.max(0, insolation) * leca.lightMetabolism * LIGHT_ENERGY_RATE * glob.size * ticksElapsed;
  }
  void resolution; // reserved: insolationAt only needs resolution via `light.resolution`, already in options
  return desired;
}

interface Interim {
  readonly prevId: number;
  readonly memberGlobIds: readonly number[];
  readonly geom: Geom;
  readonly energyCapacity: number;
  energy: number; // mutated by predation after field+light+cost are applied
  readonly starvedBeforePredation: boolean;
  readonly age: number;
}

/**
 * Pairwise predation among this step's already-updated (field+light+
 * cost applied) interim organisms: a strictly larger organism in real
 * encounter range of a strictly smaller one drains a bounded, capacity-
 * capped fraction of the smaller one's current reserve -- a real,
 * conservative transfer (what the predator gains, the prey loses, down
 * to the last unit), mutating `interim` in place. Pairs are processed
 * closest-first (see this module's header comment on resolution order).
 */
function applyPredation(interim: Interim[], ticksElapsed: number): void {
  const pairs: { predator: number; prey: number; dist: number }[] = [];
  for (let i = 0; i < interim.length; i++) {
    for (let j = 0; j < interim.length; j++) {
      if (i === j) continue;
      const a = interim[i]!;
      const b = interim[j]!;
      if (a.geom.totalSize <= b.geom.totalSize) continue; // only the strictly larger side is ever a predator in a given ordered pair
      const dist = distance(a.geom, b.geom);
      if (dist <= proximityThreshold(a.geom, b.geom)) {
        pairs.push({ predator: i, prey: j, dist });
      }
    }
  }
  pairs.sort((x, y) => x.dist - y.dist);

  for (const { predator, prey } of pairs) {
    const predatorOrganism = interim[predator]!;
    const preyOrganism = interim[prey]!;
    if (preyOrganism.energy <= 0 || predatorOrganism.energy <= 0) continue; // nothing left to take, or predator itself already dead
    const headroom = Math.max(0, predatorOrganism.energyCapacity - predatorOrganism.energy);
    // An absolute drain capacity (see PREDATION_RATE's own comment),
    // not a fraction of the prey's current reserve -- capable of fully
    // draining (and killing) a smaller prey within one window, not just
    // asymptotically approaching it.
    const capacity = PREDATION_RATE * predatorOrganism.geom.totalSize * ticksElapsed;
    const transfer = Math.min(capacity, headroom, preyOrganism.energy);
    if (transfer <= 0) continue;
    preyOrganism.energy -= transfer;
    predatorOrganism.energy += transfer;
  }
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
  options?: MetabolismOptions,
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

  const frozen: TrackedOrganism[] = [];
  const interim: Interim[] = [];

  for (let p = 0; p < aliveTracked.length; p++) {
    const prevOrganism = aliveTracked[p]!;
    const curIndex = matched.get(p);
    if (curIndex === undefined) {
      // Unmatched: frozen, per this module's stated limitation -- see
      // header comment.
      frozen.push(prevOrganism);
      continue;
    }
    const { organism, geom } = currentGeoms[curIndex]!;
    const energyCapacity = ENERGY_CAPACITY_PER_SIZE * geom.totalSize;

    const field1 = computeFieldUptakeDesire(organism, globById, lecaByGlobId, field.channels, resolution, height, ticksElapsed);
    const lightDesired = options?.light
      ? computeLightUptakeDesire(organism, globById, lecaByGlobId, resolution, options.light, ticksElapsed)
      : 0;
    const totalDesired = field1.desired + lightDesired;
    const headroom = Math.max(0, energyCapacity - prevOrganism.energy);
    const actualUptake = Math.min(totalDesired, headroom);
    const scale = totalDesired > 0 ? actualUptake / totalDesired : 0;

    // Genuinely deplete the live field by what was actually drawn
    // (scaled down proportionally with the rest of this step's uptake
    // if the capacity cap bound it), per member, per that member's own
    // channel -- floored at 0 so a cell already near-empty just caps
    // out rather than going negative (a small, stated non-conservation
    // at that floor, same discipline as the rest of this project's
    // approximations). Light contributes nothing here -- see this
    // module's header comment on why light is never depleted.
    if (scale > 0) {
      for (const { glob, perChannel } of field1.perMember) {
        const idx = cellIndex(resolution, height, glob.centroidX, glob.centroidY);
        for (const channelName of Object.keys(perChannel) as FieldChannelName[]) {
          const amount = perChannel[channelName]! * scale;
          if (amount <= 0) continue;
          const channel = field.channels[channelName];
          channel[idx] = Math.max(0, channel[idx]! - amount);
        }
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

    const energyAfterMetabolism = Math.max(0, Math.min(energyCapacity, prevOrganism.energy + actualUptake - cost));

    interim.push({
      prevId: prevOrganism.id,
      memberGlobIds: organism.memberGlobIds,
      geom,
      energyCapacity,
      energy: energyAfterMetabolism,
      starvedBeforePredation: energyAfterMetabolism <= 0,
      age: newAge,
    });
  }

  // Predation: a second, pairwise pass over this step's already-
  // metabolized organisms -- see applyPredation's own doc comment.
  applyPredation(interim, ticksElapsed);

  const prevById = new Map(aliveTracked.map((o) => [o.id, o]));
  const updated: TrackedOrganism[] = frozen;
  for (const entry of interim) {
    const dead = entry.energy <= 0;
    const prevOrganism = prevById.get(entry.prevId)!;
    const base = {
      id: entry.prevId,
      memberGlobIds: entry.memberGlobIds,
      x: entry.geom.x,
      y: entry.geom.y,
      totalSize: entry.geom.totalSize,
      energy: Math.max(0, entry.energy),
      energyCapacity: entry.energyCapacity,
      age: entry.age,
      // A continuing organism keeps its own real ancestry -- this is
      // the SAME tracked individual as last window, not a new one, so
      // its generation/parentIds (set once, at birth, by
      // @biology/lineage or left as root defaults) never change here.
      generation: prevOrganism.generation,
      ...(prevOrganism.parentIds ? { parentIds: prevOrganism.parentIds } : {}),
      ...(prevOrganism.compatibilityAllele !== undefined ? { compatibilityAllele: prevOrganism.compatibilityAllele } : {}),
      ...(prevOrganism.lightMetabolism !== undefined ? { lightMetabolism: prevOrganism.lightMetabolism } : {}),
    };
    if (dead) {
      const causeOfDeath: CauseOfDeath = entry.starvedBeforePredation ? "starvation" : "predation";
      updated.push({ ...base, alive: false, causeOfDeath, diedAtTick: tick });
    } else {
      updated.push({ ...base, alive: true });
    }
  }

  let nextId = population.nextId;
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
      // A root by default -- @biology/lineage may retroactively claim
      // this exact entry (by id, same step) if it correlates to one of
      // its own pending reproduction seeds; stepMetabolism itself
      // never knows about lineage (see TrackedOrganism's own doc
      // comments).
      generation: 0,
    });
  }
  // unmatchedPrev's organisms are already pushed above (frozen) --
  // nothing further to do for them here.
  void unmatchedPrev;

  return { organisms: [...updated, ...deadTracked], nextId };
}
