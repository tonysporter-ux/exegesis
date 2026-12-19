/**
 * Lineage: wires this project's ALREADY-BUILT offspring-genetics
 * machinery (reproduction.ts's produceOffspring, used until now only
 * inside sapience.ts's one-shot, ephemeral checkSapience) into the LIVE,
 * continuing Deep-Dive simulation (planet/index.ts), so a real
 * reproduction event can actually happen while the user is watching a
 * world run, with real recorded ancestry (TrackedOrganism.parentIds/
 * generation, metabolism.ts) -- not just a pass/fail rung verdict that
 * throws its own simulated generations away.
 *
 * Gate, explicitly stated: live reproduction only runs once this
 * world's biology has reached the "sexual-reproduction" rung or later
 * (rungAtLeast, @biology/index). This was offered as one of two options
 * in a clarifying question; the user's own answer didn't resolve it
 * directly ("Look at the new labs"), so this is the recommended default
 * taken up instead, stated here rather than silently assumed: it reuses
 * this project's EXISTING encounter-based rung logic
 * (findSexualReproductionCandidates, sexual-reproduction.ts) rather
 * than inventing a second, unrelated reproduction rule for the pre-rung
 * period (an asexual-budding alternative was the other offered option,
 * not taken).
 *
 * Trigger, also explicitly stated: a deterministic ENERGY SURPLUS
 * THRESHOLD, not a random/seeded-chance roll -- the recommended default
 * from the same clarifying question, taken up because the user's answer
 * didn't pick between the two offered options either. Only a tracked
 * organism (metabolism.ts) with a real energy surplus
 * (>= REPRODUCTION_SURPLUS_FRACTION of its own capacity) is eligible,
 * and each qualifying parent pays a real cost
 * (REPRODUCTION_COST_FRACTION of its own capacity) debited from its
 * actual reserve -- a real, conservative transfer out of the parents
 * (same discipline as metabolism.ts's own predation transfer), separate
 * from and not funding the field seed below (see next paragraph).
 *
 * Genetics mode, a real decision made HERE and not inherited from
 * sapience.ts's own choice: this module always calls produceOffspring
 * with `genetics: { inheritance: "discrete" }`. sapience.ts
 * deliberately leaves genetics OFF, but for a different question
 * (whether reproduction alone can sustain population growth, where its
 * own survey found genetics doesn't help) -- this module's question is
 * different: the user's own stated long-term goal is a tree of life,
 * which only means anything if lineages can actually DIVERGE in
 * heritable traits over generations, and reproduction.ts's own header
 * comment is explicit that "discrete" (Mendelian-style) inheritance is
 * the mode that preserves population variance across generations,
 * while "blend" structurally erodes it. Ancestry tracking (this
 * module's own immediate job) doesn't yet DO anything with the inherited
 * traits beyond letting them exist in the real field seed -- speciation
 * detection (comparing lineages' inherited traits) is explicitly
 * future, separate work (see docs/ARCHITECTURE.md), not built here.
 *
 * Why a qualifying event does NOT directly create a TrackedOrganism:
 * every entity this project ever tracks comes from individuateChannels's
 * own real detection of existing field structure -- nothing in this
 * codebase has ever invented an entity's existence out of nothing, and
 * keeping that discipline matters more than reproduction being simple.
 * So this module:
 *
 *  1. Finds real sexual-reproduction candidates THIS window
 *     (findSexualReproductionCandidates, against the SAME real
 *     globs/lecaCandidates this step's metabolism already used -- not a
 *     synthetic AugmentedField the way checkSapience uses), restricted
 *     to pairs where BOTH sides resolve to a currently-tracked, alive,
 *     eligible TrackedOrganism (a side whose member glob ids don't
 *     match any live-this-window Organism grouping -- e.g. a frozen,
 *     unmatched tracked organism -- is excluded, same discipline
 *     metabolism.ts already applies to predation and metabolism
 *     itself).
 *  2. For each qualifying pair (closest real distance first, same
 *     greedy, each-organism-consumed-once convention as
 *     metabolism.ts's own matchOrganisms/applyPredation), debits both
 *     parents' energy and calls the real, already-tested
 *     produceOffspring (placement: "offset-past-winner" -- reusing
 *     sapience.ts's own empirically-validated finding that "midpoint"
 *     placement collapses 90%+ of offspring straight back into one of
 *     their own parent organisms, which would make live reproduction
 *     almost never actually produce anything new to detect).
 *  3. Injects a real perturbation into the LIVE field (not a synthetic
 *     glob list) at the offspring's own real (x, y), within its own
 *     real inherited coreSystem's two sustaining channels, scaled by
 *     its own real inherited `size` trait -- genetics determines WHAT
 *     gets seeded; whether anything real actually grows there, survives
 *     this project's own persistence check, and gets detected as a
 *     genuinely new organism next window is NOT guaranteed, same honest
 *     uncertainty every other rung transition in this project already
 *     has.
 *  4. Keeps a PendingSeed (parent ids, location, planted tick) for a
 *     bounded real window (PENDING_SEED_LIFETIME_TICKS) so a plausible
 *     realization can be RECOGNIZED, not guaranteed. Each step, BEFORE
 *     finding new events, every organism stepMetabolism created fresh
 *     THIS window (recognizable by age === 0 -- the one and only moment
 *     age is ever 0: a continuing matched organism's age is always
 *     prevAge + ticksElapsed > 0, and a frozen organism keeps its own
 *     prior age) is checked against every still-live pending seed, by
 *     real distance, claiming the closest unclaimed pair within a real
 *     claim radius. A claimed organism's parentIds/generation are
 *     retroactively set on that exact tracked entry -- this module
 *     never creates a TrackedOrganism itself, only ever amends one
 *     stepMetabolism already created, or leaves one alone as an
 *     ordinary, parentless root. An unclaimed pending seed past its own
 *     lifetime is simply dropped -- that attempt failed, honestly, with
 *     no further record kept (the same way an unqualified rung attempt
 *     elsewhere leaves no record beyond the world simply staying where
 *     it was).
 *
 * All numeric constants below (other than those reused from elsewhere
 * in this project) are stated, invented free parameters, same
 * discipline as metabolism.ts's own -- this project has no real
 * reproductive-cost or seed-viability data to derive them from.
 */

import type { FieldChannelName } from "@core/types";
import { PERSISTENCE_CHECK_STEPS } from "@ias/index";
import type { RngStream } from "@core/rng";
import { SYSTEM_A_CHANNELS, SYSTEM_B_CHANNELS } from "./luca";
import type { LecaCandidateNiche } from "./leca";
import { groupIntoOrganisms, findSexualReproductionCandidates, ENCOUNTER_RADII_MULTIPLIER, type SexualReproductionCandidate } from "./sexual-reproduction";
import { produceOffspring, type ReproductionField } from "./reproduction";
import { distance, cellIndex, type Geom, type TrackedOrganism, type Population } from "./metabolism";

/** Fraction of its own energy capacity an organism must hold to be
 * eligible to found a reproduction event -- comfortably above
 * metabolism.ts's own BIRTH_ENERGY_FRACTION (0.5) starting point, so
 * reproduction is a genuine mark of thriving, not something every
 * organism qualifies for the moment it's detected. */
export const REPRODUCTION_SURPLUS_FRACTION = 0.8;

/** Fraction of ITS OWN capacity each parent pays, debited from its real
 * reserve, as the real survival cost of reproducing -- separate from
 * and not funding the field seed (see this module's header comment,
 * point 3). Chosen so a parent that just qualified
 * (>= REPRODUCTION_SURPLUS_FRACTION) still has a real, positive reserve
 * left afterward (0.8 - 0.3 = 0.5, the same neutral starting fraction
 * BIRTH_ENERGY_FRACTION already uses) -- not calibrated against any
 * further target. */
export const REPRODUCTION_COST_FRACTION = 0.3;

/** Converts the offspring's own real, genetically-inherited `size`
 * trait (reproduction.ts's Offspring.size, same units as
 * IndividuatedGlob.size) into field-channel units injected per cell --
 * these are two different, never-before-connected unit systems (a
 * glob's pixel-area-ish size vs. a Gray-Scott channel's own ~0-1-ish
 * concentration scale), and this project has no real exchange rate
 * between them. Chosen so a typical inherited size (several units, see
 * reproduction.ts's MIN_OFFSPRING_SIZE and this project's own typical
 * glob sizes) injects an amount comparable to this project's own
 * typical channel magnitudes (reaction-diffusion.ts's initial seeding
 * uses u=0.5, v=0.25) -- enough to plausibly matter, not precisely
 * tuned. */
export const SEED_YIELD_PER_SIZE = 0.02;

/** Real radius (cells) the seed injection is spread over, not applied to
 * a single cell -- a lone-pixel perturbation is unlikely to survive
 * ordinary diffusion/decay long enough to be detected as real structure
 * by this project's own glob-detection pipeline. A small, stated,
 * invented spread, not derived from any measured minimum glob size. */
export const SEED_RADIUS = 2;

/** How many real ticks a pending seed stays eligible to be claimed by a
 * newly-detected organism before this module gives up on it as a failed
 * attempt -- a few persistence-check windows' worth, long enough for
 * slow-forming structure to show up and be confirmed, short enough that
 * an old, clearly-unrealized seed doesn't linger forever. Built on
 * @ias/index's own real constant rather than a second hardcoded
 * number. */
export const PENDING_SEED_LIFETIME_TICKS = PERSISTENCE_CHECK_STEPS * 3;

/** Real distance within which a freshly-detected (age === 0) organism is
 * recognized as the plausible realization of a pending seed -- reuses
 * ENCOUNTER_RADII_MULTIPLIER's own spirit (the same "plausibly the same
 * / related entity" scale every other such judgment in this project
 * uses) against the seed's own small nominal radius (SEED_RADIUS) plus
 * the newly-detected organism's real radius, rather than a separately
 * invented distance. */
function claimRadius(organism: Geom): number {
  const organismRadius = Math.sqrt(organism.totalSize / Math.PI);
  return (SEED_RADIUS + organismRadius) * ENCOUNTER_RADII_MULTIPLIER;
}

export interface PendingSeed {
  readonly id: number;
  readonly parentIds: readonly [number, number];
  readonly x: number;
  readonly y: number;
  readonly plantedAtTick: number;
}

export interface LineageState {
  readonly pendingSeeds: readonly PendingSeed[];
  readonly nextSeedId: number;
}

export const EMPTY_LINEAGE_STATE: LineageState = { pendingSeeds: [], nextSeedId: 0 };

export interface LineageField extends ReproductionField {
  /** Mutated in place: a qualifying event's real field seed is
   * genuinely injected into these live channels -- same discipline as
   * metabolism.ts's own direct field mutations (uptake depletion,
   * senescence drain), just adding instead of subtracting. */
  readonly channels: Record<FieldChannelName, Float64Array>;
}

/** Canonical key for a window-local Organism grouping -- sorted member
 * glob ids, joined -- used only to cross-check that a TrackedOrganism's
 * own memberGlobIds genuinely correspond to one of THIS window's real
 * Organism groupings (and so are live this window, not stale/frozen),
 * never persisted or compared across windows. */
function organismKey(memberGlobIds: readonly number[]): string {
  return [...memberGlobIds].sort((a, b) => a - b).join(",");
}

function injectSeed(field: LineageField, x: number, y: number, channels: ReadonlySet<FieldChannelName>, amountPerCell: number): void {
  const resolution = field.resolution;
  const height = field.height ?? resolution;
  for (let dx = -SEED_RADIUS; dx <= SEED_RADIUS; dx++) {
    for (let dy = -SEED_RADIUS; dy <= SEED_RADIUS; dy++) {
      if (dx * dx + dy * dy > SEED_RADIUS * SEED_RADIUS) continue;
      const idx = cellIndex(resolution, height, x + dx, y + dy);
      for (const channelName of channels) {
        const channel = field.channels[channelName];
        channel[idx] = (channel[idx] ?? 0) + amountPerCell;
      }
    }
  }
}

/**
 * Advances lineage tracking by one step, covering the same real window
 * `stepMetabolism` was just called for (claim-eligibility and seed
 * expiry both reason in real tick counts, so this must be called with
 * the simulation's current real tick, same convention as
 * stepMetabolism's own `tick` parameter).
 *
 * `population` must be stepMetabolism's own just-returned Population for
 * this same window -- this function only ever amends entries already in
 * it (claiming a pending seed, debiting a reproduction cost) or injects
 * into the live field; it never appends a new TrackedOrganism itself
 * (see this module's header comment).
 */
export function stepLineage(
  population: Population,
  lineage: LineageState,
  field: LineageField,
  lecaCandidates: readonly LecaCandidateNiche[],
  tick: number,
  rng: RngStream,
): { population: Population; lineage: LineageState } {
  const byId = new Map(population.organisms.map((o) => [o.id, o]));

  // Step 1: claim. Every organism stepMetabolism created fresh this
  // exact window (age === 0, no parentIds yet) is checked against every
  // still-live pending seed, closest real pair first, each side claimed
  // at most once -- same greedy, closest-first convention as
  // metabolism.ts's own matchOrganisms/applyPredation.
  const freshThisWindow = population.organisms.filter((o) => o.alive && o.age === 0 && o.parentIds === undefined);
  const claimPairs: { seedIndex: number; orgId: number; dist: number }[] = [];
  for (let s = 0; s < lineage.pendingSeeds.length; s++) {
    const seed = lineage.pendingSeeds[s]!;
    for (const organism of freshThisWindow) {
      const d = distance({ x: seed.x, y: seed.y, totalSize: 0 }, organism);
      if (d <= claimRadius(organism)) claimPairs.push({ seedIndex: s, orgId: organism.id, dist: d });
    }
  }
  claimPairs.sort((a, b) => a.dist - b.dist);

  const claimedSeeds = new Set<number>();
  const claimedOrgs = new Set<number>();
  const claims = new Map<number, PendingSeed>(); // orgId -> the seed it realized
  for (const pair of claimPairs) {
    if (claimedSeeds.has(pair.seedIndex) || claimedOrgs.has(pair.orgId)) continue;
    claimedSeeds.add(pair.seedIndex);
    claimedOrgs.add(pair.orgId);
    claims.set(pair.orgId, lineage.pendingSeeds[pair.seedIndex]!);
  }

  const claimedOrganisms: TrackedOrganism[] = population.organisms.map((organism) => {
    const claimedFrom = claims.get(organism.id);
    if (!claimedFrom) return organism;
    const [parentAId, parentBId] = claimedFrom.parentIds;
    const parentA = byId.get(parentAId);
    const parentB = byId.get(parentBId);
    const generation = 1 + Math.max(parentA?.generation ?? 0, parentB?.generation ?? 0);
    return { ...organism, parentIds: claimedFrom.parentIds, generation };
  });

  // Unclaimed seeds past their own lifetime are dropped -- a failed
  // attempt, honestly reported by simply ceasing to exist (see header
  // comment).
  const survivingSeeds = lineage.pendingSeeds.filter(
    (seed, i) => !claimedSeeds.has(i) && tick - seed.plantedAtTick < PENDING_SEED_LIFETIME_TICKS,
  );

  // Step 2: find new events. Real sexual-reproduction candidates this
  // window, against the SAME real globs/lecaCandidates metabolism just
  // used -- restricted to pairs where both sides resolve to a
  // currently-tracked, alive, eligible TrackedOrganism (a frozen,
  // unmatched tracked organism's stale memberGlobIds won't match any
  // live-this-window Organism key, so it's naturally excluded, not
  // specially flagged).
  const liveKeys = new Set(groupIntoOrganisms(field, lecaCandidates).map((o) => organismKey(o.memberGlobIds)));
  const trackedByKey = new Map<string, TrackedOrganism>();
  for (const organism of claimedOrganisms) {
    if (!organism.alive) continue;
    const key = organismKey(organism.memberGlobIds);
    if (liveKeys.has(key)) trackedByKey.set(key, organism);
  }

  const candidates = findSexualReproductionCandidates(field, lecaCandidates);
  const eventCandidates: { candidate: SexualReproductionCandidate; parentA: TrackedOrganism; parentB: TrackedOrganism }[] = [];
  for (const candidate of candidates) {
    const parentA = trackedByKey.get(organismKey(candidate.organismA.memberGlobIds));
    const parentB = trackedByKey.get(organismKey(candidate.organismB.memberGlobIds));
    if (!parentA || !parentB) continue; // not currently tracked/live -- see header comment
    if (parentA.energy / parentA.energyCapacity < REPRODUCTION_SURPLUS_FRACTION) continue;
    if (parentB.energy / parentB.energyCapacity < REPRODUCTION_SURPLUS_FRACTION) continue;
    eventCandidates.push({ candidate, parentA, parentB });
  }
  eventCandidates.sort((x, y) => x.candidate.distance - y.candidate.distance);

  const usedParents = new Set<number>();
  const newSeeds: PendingSeed[] = [];
  let nextSeedId = lineage.nextSeedId;
  const energyDebits = new Map<number, number>(); // organism id -> new energy

  for (const { candidate, parentA, parentB } of eventCandidates) {
    if (usedParents.has(parentA.id) || usedParents.has(parentB.id)) continue;
    usedParents.add(parentA.id);
    usedParents.add(parentB.id);

    energyDebits.set(parentA.id, parentA.energy - REPRODUCTION_COST_FRACTION * parentA.energyCapacity);
    energyDebits.set(parentB.id, parentB.energy - REPRODUCTION_COST_FRACTION * parentB.energyCapacity);

    const offspring = produceOffspring(candidate, field, lecaCandidates, {
      placement: "offset-past-winner",
      genetics: { rng: rng.child(`lineage-${tick}-${parentA.id}-${parentB.id}`), inheritance: "discrete" },
    });
    const ownChannels = offspring.coreSystem === "A" ? SYSTEM_A_CHANNELS : SYSTEM_B_CHANNELS;
    injectSeed(field, offspring.x, offspring.y, ownChannels, offspring.size * SEED_YIELD_PER_SIZE);

    newSeeds.push({ id: nextSeedId++, parentIds: [parentA.id, parentB.id], x: offspring.x, y: offspring.y, plantedAtTick: tick });
  }

  const finalOrganisms = claimedOrganisms.map((organism) => {
    const newEnergy = energyDebits.get(organism.id);
    return newEnergy === undefined ? organism : { ...organism, energy: Math.max(0, newEnergy) };
  });

  return {
    population: { organisms: finalOrganisms, nextId: population.nextId },
    lineage: { pendingSeeds: [...survivingSeeds, ...newSeeds], nextSeedId },
  };
}
