/**
 * Speciation detection: recognizing when two currently-living branches
 * of ONE real, already-tracked family (see @biology/lineage's
 * parentIds/generation) have measurably diverged, rather than
 * asserting a tree-of-life shape this project hasn't actually earned.
 *
 * What's really available to compare, stated plainly: this project's
 * live Deep-Dive pipeline does NOT currently carry a rich, persisted
 * genome per organism. `TrackedOrganism` (metabolism.ts) only ever
 * records `parentIds`/`generation` -- real ancestry bookkeeping, set
 * once at birth -- never a snapshotted genotype. Every other
 * reproduction-related trait (`coreSystem`, `compatibilityAllele`,
 * `lightMetabolism`, `mutatedTraits`) is produced fresh, per
 * organism, per window, by `findLecaCandidateNiches` reading the
 * ACTUAL, currently-growing chemistry -- `produceOffspring`'s own
 * genetic draw (see @biology/lineage's `stepLineage`) only ever
 * biases WHAT gets seeded into the live field at conception; it does
 * not, and cannot, force what the field's own real chemistry goes on
 * to look like by the time it's detected as a live organism. And of
 * the two experimental LECA fields, only `coreSystem` is ever actually
 * populated by this project's live pipeline -- `compatibilityAllele`
 * and `lightMetabolism` are assigned only inside sapience.ts's
 * separate, ephemeral, synthetic-field check (`checkSapience`'s own
 * survey), never for a real glob the live Deep-Dive detects. So, as of
 * this module, the ONLY real, continuously-remeasurable, two-valued
 * heritable-ish signal this engine's live field actually produces is
 * `coreSystem` ("A" | "B") -- a coarse, binary notion of "species" by
 * construction, not a rich genetic distance. That's stated here
 * rather than dressed up as more than it is; a richer signal (wiring
 * compatibilityAllele/lightMetabolism into the live pipeline the same
 * way coreSystem already is) is real future work, not done here.
 *
 * Given that, this module measures, every window, each currently-alive
 * TrackedOrganism's real system composition -- a straight tally of its
 * OWN member niches' real, freshly-detected coreSystem values this
 * exact step (majority wins, ties toward "A", the same >= convention
 * leca.ts's own `coreA >= coreB` rule already uses) -- never a stored,
 * aging snapshot. An organism with no LECA-bearing member niche this
 * window (e.g. a tracked entity whose niches currently fail LECA's own
 * bar) honestly has NO measurement, and is excluded rather than
 * defaulted to a system it was never shown to have.
 *
 * "Speciation" here means: two currently-alive organisms that share a
 * real most-recent common ancestor (MRCA) -- found by walking
 * `parentIds` through the FULL historical population (metabolism.ts
 * never evicts a dead TrackedOrganism, so this ancestry graph is real,
 * not reconstructed or guessed) -- whose real measured systems
 * disagree RIGHT NOW. This deliberately excludes two organisms that
 * only happen to share a common DESCENDANT (e.g. two originally
 * distinct-system root organisms that once interbred): sharing a
 * common ancestor requires the MRCA to be a real ancestor of BOTH,
 * which two roots can never satisfy (a root has no ancestors by
 * definition), so pre-existing diversity between two founders is never
 * mistaken for divergence that happened WITHIN one lineage. A direct
 * parent/child pair counts too -- the parent itself stands in as its
 * own MRCA when one organism is a real ancestor of the other.
 *
 * A single matching window is not treated as proof -- the same
 * chemistry noise this project already requires LUCA/LECA/multicellular
 * detection to survive (PERSISTENCE_CHECK_STEPS) could just as easily
 * flip one organism's measured majority for one tick. A candidate
 * divergence between a given pair of organism ids must be observed on
 * every consecutive step for SPECIATION_CONFIRMATION_STEPS real ticks
 * (reusing @ias/index's own PERSISTENCE_CHECK_STEPS rather than
 * inventing a second persistence constant) before this module confirms
 * it as a real event; an interruption (either organism dying, the
 * systems re-converging, or a measurement briefly going missing) resets
 * that candidate's count back to zero rather than carrying a partial
 * streak through a gap it didn't actually observe.
 */

import { PERSISTENCE_CHECK_STEPS } from "@ias/index";
import type { LecaCandidateNiche } from "./leca";
import type { Population, TrackedOrganism } from "./metabolism";

/** How many consecutive real ticks a candidate divergence between the
 * same pair of organism ids must be observed, uninterrupted, before
 * this module confirms it as a real speciation event -- reused from
 * @ias/index rather than a second invented persistence window, same
 * discipline as @biology/lineage's own PENDING_SEED_LIFETIME_TICKS. */
export const SPECIATION_CONFIRMATION_STEPS = PERSISTENCE_CHECK_STEPS;

/** Bounds confirmed-event memory the same way this project's other
 * experimental labs cap their own event/candidate logs (see
 * src/protocell/model.ts, src/matrix/model.ts) -- oldest dropped first. */
export const MAX_CONFIRMED_EVENTS = 100;

export interface SpeciationCandidate {
  readonly mrcaId: number;
  readonly organismAId: number;
  readonly organismBId: number;
  readonly systemA: "A" | "B";
  readonly systemB: "A" | "B";
  readonly firstObservedTick: number;
  readonly consecutiveTicks: number;
}

export interface ConfirmedSpeciationEvent {
  readonly mrcaId: number;
  readonly organismAId: number;
  readonly organismBId: number;
  readonly systemA: "A" | "B";
  readonly systemB: "A" | "B";
  readonly firstObservedTick: number;
  readonly confirmedAtTick: number;
}

export interface SpeciationState {
  readonly candidates: readonly SpeciationCandidate[];
  readonly confirmed: readonly ConfirmedSpeciationEvent[];
}

export const EMPTY_SPECIATION_STATE: SpeciationState = { candidates: [], confirmed: [] };

function pairKey(aId: number, bId: number): string {
  return aId < bId ? `${aId}:${bId}` : `${bId}:${aId}`;
}

/** This organism's real measured system this exact window: a tally of
 * its own member niches' freshly-detected coreSystem values, majority
 * wins (ties toward "A", same convention as leca.ts's own coreA >=
 * coreB rule). Undefined, honestly, when none of its member niches
 * carry LECA data this window -- never defaulted. */
function measuredSystem(organism: TrackedOrganism, lecaByGlobId: ReadonlyMap<number, LecaCandidateNiche>): "A" | "B" | undefined {
  let aCount = 0;
  let bCount = 0;
  for (const globId of organism.memberGlobIds) {
    const leca = lecaByGlobId.get(globId);
    if (!leca) continue;
    if (leca.coreSystem === "A") aCount++; else bCount++;
  }
  if (aCount + bCount === 0) return undefined;
  return aCount >= bCount ? "A" : "B";
}

/** Every ancestor id reachable by walking `parentIds` transitively
 * through BOTH parents, from the full historical population (alive or
 * dead -- metabolism.ts never evicts a dead TrackedOrganism, so a
 * since-died ancestor is still a real, lookup-able node here, not a
 * gap this module has to work around). Memoized per call to
 * `stepSpeciation` via `cache`, since the same ancestor subtree is
 * typically walked from many descendants in one step. */
function ancestorsOf(id: number, byId: ReadonlyMap<number, TrackedOrganism>, cache: Map<number, ReadonlySet<number>>): ReadonlySet<number> {
  const cached = cache.get(id);
  if (cached) return cached;
  const organism = byId.get(id);
  const result = new Set<number>();
  if (organism?.parentIds) {
    for (const parentId of organism.parentIds) {
      result.add(parentId);
      for (const further of ancestorsOf(parentId, byId, cache)) result.add(further);
    }
  }
  cache.set(id, result);
  return result;
}

/** The most-recent common ancestor of two organisms, or undefined if
 * they share none -- undefined covers both "genuinely unrelated" and
 * "only related through a common descendant", which this module must
 * NOT treat as sharing an MRCA (see header comment). "Most recent"
 * picked deterministically as the highest id among the shared
 * ancestors, since this project's ids are assigned in strictly
 * increasing creation order (Population.nextId), so a higher id is
 * always a later, and so more recent, real organism. */
function mostRecentCommonAncestor(
  aId: number,
  bId: number,
  byId: ReadonlyMap<number, TrackedOrganism>,
  cache: Map<number, ReadonlySet<number>>,
): number | undefined {
  const ancestorsA = ancestorsOf(aId, byId, cache);
  const ancestorsB = ancestorsOf(bId, byId, cache);
  if (ancestorsA.has(bId)) return bId; // b is a real ancestor of a
  if (ancestorsB.has(aId)) return aId; // a is a real ancestor of b
  let best: number | undefined;
  for (const candidate of ancestorsA) {
    if (!ancestorsB.has(candidate)) continue;
    if (best === undefined || candidate > best) best = candidate;
  }
  return best;
}

/**
 * Advances speciation detection by one step, covering the same real
 * window `stepLineage` was just called for (consecutive-tick counting
 * reasons in real tick counts, same convention as stepLineage's own
 * `tick` parameter). `population` should be stepLineage's own
 * just-returned Population; `lecaCandidates` the same real, this-window
 * candidates every other biology step this tick already used.
 */
export function stepSpeciation(
  population: Population,
  lecaCandidates: readonly LecaCandidateNiche[],
  speciation: SpeciationState,
  tick: number,
): SpeciationState {
  const byId = new Map(population.organisms.map((o) => [o.id, o]));
  const lecaByGlobId = new Map(lecaCandidates.map((c) => [c.globId, c]));
  const ancestorCache = new Map<number, ReadonlySet<number>>();

  const alive = population.organisms.filter((o) => o.alive);
  const measured: { organism: TrackedOrganism; system: "A" | "B" }[] = [];
  for (const organism of alive) {
    const system = measuredSystem(organism, lecaByGlobId);
    if (system) measured.push({ organism, system });
  }

  // Every pair this window that genuinely shares an MRCA and currently
  // disagrees in measured system -- O(n^2) over currently-alive,
  // currently-measured organisms, which this project's own population
  // scale (dozens, not thousands) makes cheap; no need for a cleverer
  // grouping structure at this scale.
  const observedThisStep = new Map<string, { mrcaId: number; aId: number; bId: number; systemA: "A" | "B"; systemB: "A" | "B" }>();
  for (let i = 0; i < measured.length; i++) {
    for (let j = i + 1; j < measured.length; j++) {
      const a = measured[i]!;
      const b = measured[j]!;
      if (a.system === b.system) continue;
      const mrcaId = mostRecentCommonAncestor(a.organism.id, b.organism.id, byId, ancestorCache);
      if (mrcaId === undefined) continue;
      observedThisStep.set(pairKey(a.organism.id, b.organism.id), {
        mrcaId,
        aId: a.organism.id,
        bId: b.organism.id,
        systemA: a.system,
        systemB: b.system,
      });
    }
  }

  const newCandidates: SpeciationCandidate[] = [];
  const newlyConfirmed: ConfirmedSpeciationEvent[] = [];
  const priorByKey = new Map(speciation.candidates.map((c) => [pairKey(c.organismAId, c.organismBId), c]));

  for (const [key, observed] of observedThisStep) {
    const prior = priorByKey.get(key);
    const consecutiveTicks = (prior?.consecutiveTicks ?? 0) + 1;
    const firstObservedTick = prior?.firstObservedTick ?? tick;
    if (consecutiveTicks >= SPECIATION_CONFIRMATION_STEPS) {
      newlyConfirmed.push({
        mrcaId: observed.mrcaId,
        organismAId: observed.aId,
        organismBId: observed.bId,
        systemA: observed.systemA,
        systemB: observed.systemB,
        firstObservedTick,
        confirmedAtTick: tick,
      });
      // Confirmed once -- dropped from `candidates`, not re-confirmed
      // every subsequent step the same two organisms keep disagreeing.
    } else {
      newCandidates.push({
        mrcaId: observed.mrcaId,
        organismAId: observed.aId,
        organismBId: observed.bId,
        systemA: observed.systemA,
        systemB: observed.systemB,
        firstObservedTick,
        consecutiveTicks,
      });
    }
  }

  const confirmed = [...speciation.confirmed, ...newlyConfirmed];
  const overflow = confirmed.length - MAX_CONFIRMED_EVENTS;

  return {
    candidates: newCandidates,
    confirmed: overflow > 0 ? confirmed.slice(overflow) : confirmed,
  };
}
