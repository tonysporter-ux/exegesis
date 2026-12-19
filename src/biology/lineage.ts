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
 * module's own original job) initially did nothing with the inherited
 * traits beyond letting them exist in the real field seed -- speciation
 * detection (@biology/speciation) was built as explicitly future,
 * separate work, against whatever real heritable signal happened to
 * already exist.
 *
 * UPDATE, same session as speciation detection: that signal turned out
 * to be thinner than it looked. `compatibilityAllele`/`lightMetabolism`
 * (leca.ts) were never actually populated for anything the live
 * Deep-Dive detects -- only `sapience.ts`'s own ephemeral, synthetic
 * survey ever assigned them, so `coreSystem` was the ONLY real
 * heritable-ish signal in the live field at all. This module now
 * assigns + carries forward real `compatibilityAllele`/`lightMetabolism`
 * values directly on `TrackedOrganism` itself (see
 * `assignRootGenetics`/`withOrganismGenetics` below) -- deliberately
 * NOT the globId-keyed, per-tick route `leca.ts`'s own
 * `assignCompatibilityAlleles`/`assignLightMetabolism` were built for,
 * because this project's live field recomputes glob ids fresh from
 * scratch every window (no stable glob identity to key a persisted
 * trait on at all); `TrackedOrganism.id` is this project's own already-
 * established stable identity (the same one `parentIds`/`generation`
 * already rely on), so that's what a real, non-fabricated persisted
 * genotype has to be keyed on here. This is additive data only --
 * `groupIntoOrganisms`'s own `compatibilityGate` (the behavior that
 * actually prevents fusion on an allele mismatch, with its own
 * documented population-level trade-offs in docs/ARCHITECTURE.md's
 * "Allorecognition" entry) is deliberately NOT turned on by this
 * change; that remains a separate, bigger decision about this world's
 * actual population dynamics, left untouched here.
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
import { assignCompatibilityAlleles, assignLightMetabolism, type LecaCandidateNiche } from "./leca";
import { groupIntoOrganisms, findSexualReproductionCandidates, ENCOUNTER_RADII_MULTIPLIER, type SexualReproductionCandidate } from "./sexual-reproduction";
import { produceOffspring, type ReproductionField } from "./reproduction";
import { distance, cellIndex, type Geom, type TrackedOrganism, type Population } from "./metabolism";

/** Reuses the EXACT allele-space-size (4) this project's own
 * allorecognition/compatibility-gate survey already used (see
 * docs/ARCHITECTURE.md's "Allorecognition" entry) -- not a freshly
 * invented number, chosen here purely for comparability with that
 * prior empirical finding, which is the only real precedent this
 * project has for picking a value at all. */
export const COMPATIBILITY_ALLELE_SPACE_SIZE = 4;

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
  /** The real, seed-reproducible values `produceOffspring` actually
   * computed for this specific offspring at conception (see this
   * module's own `withOrganismGenetics`) -- carried here so a later
   * claim can copy the REAL inherited value onto the realized
   * organism, rather than that organism falling through to
   * `assignRootGenetics`'s root-style fresh hash (which would silently
   * discard real inheritance and invent an unrelated value instead). */
  readonly compatibilityAllele?: number;
  readonly lightMetabolism?: number;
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

/** Assigns a real `compatibilityAllele` + `lightMetabolism` to every
 * currently-root organism (`parentIds === undefined`) that doesn't
 * already carry one -- the same deterministic (rootSeed, id) hash
 * leca.ts's own `assignCompatibilityAlleles`/`assignLightMetabolism`
 * already use for ORIGINAL niches, just keyed on this organism's own
 * stable id instead of an ephemeral per-window globId (see leca.ts's
 * own doc comments on those two fields for why a globId-keyed value
 * would be meaningless noise once this project's live field keeps
 * reflowing). This reuses those exact tested functions rather than
 * reimplementing their hash -- the synthetic single-candidate array is
 * just plumbing to feed a stable organism id through an already-tested
 * function, not a second mixing function.
 *
 * Only ever touches a genuine, still-unassigned root: a claimed
 * offspring already has both real inherited values (copied from its
 * own PendingSeed, see the claim step above) before this ever runs, so
 * `parentIds !== undefined` alone is enough to skip it -- this
 * function never overwrites a real inherited value with an unrelated
 * root-style hash. */
function assignRootGenetics(organisms: readonly TrackedOrganism[], rootSeed: number): TrackedOrganism[] {
  return organisms.map((organism) => {
    if (organism.parentIds !== undefined) return organism;
    if (organism.compatibilityAllele !== undefined && organism.lightMetabolism !== undefined) return organism;
    const synthetic: LecaCandidateNiche = { globId: organism.id, coreSystem: "A", shellSystem: "B" };
    // The trailing `!`s are real, not a type-system workaround: these
    // two functions unconditionally set these fields on every
    // candidate they return (see leca.ts) -- their shared type just
    // keeps both fields optional because an ORIGINAL niche may or may
    // not have gone through them yet, which doesn't apply here.
    const compatibilityAllele: number =
      organism.compatibilityAllele ?? assignCompatibilityAlleles([synthetic], rootSeed, COMPATIBILITY_ALLELE_SPACE_SIZE)[0]!.compatibilityAllele!;
    const lightMetabolism: number = organism.lightMetabolism ?? assignLightMetabolism([synthetic], rootSeed)[0]!.lightMetabolism!;
    return { ...organism, compatibilityAllele, lightMetabolism };
  });
}

/** Overrides the two real contact niches' `compatibilityAllele`/
 * `lightMetabolism` with each PARENT ORGANISM's own real, persisted
 * value (see `TrackedOrganism.compatibilityAllele`/`lightMetabolism`)
 * before handing the field's own `lecaCandidates` to `produceOffspring`
 * -- never a per-glob invention. This matches the exact, already
 * empirically-validated fix in docs/ARCHITECTURE.md's "Allorecognition"
 * entry: one genotype per INDIVIDUAL (organism), applied consistently
 * across every one of its own member niches, not a fresh independent
 * value per glob. Both parents' own real values apply to every one of
 * their own member globs, not only whichever specific glob happens to
 * be the nearest contact point `produceOffspring` ends up reading from
 * -- an organism's genotype doesn't depend on which of its cells
 * happens to touch another organism first. Returns `lecaCandidates`
 * itself, unmutated and uncopied, when neither parent carries either
 * trait yet (the common case before this world's roots are first
 * assigned), so this is a true no-op until there's real data to carry
 * through. */
function withOrganismGenetics(
  lecaCandidates: readonly LecaCandidateNiche[],
  parentA: TrackedOrganism,
  parentB: TrackedOrganism,
): readonly LecaCandidateNiche[] {
  const overrides = new Map<number, Pick<LecaCandidateNiche, "compatibilityAllele" | "lightMetabolism">>();
  for (const organism of [parentA, parentB]) {
    if (organism.compatibilityAllele === undefined && organism.lightMetabolism === undefined) continue;
    const override = {
      ...(organism.compatibilityAllele !== undefined ? { compatibilityAllele: organism.compatibilityAllele } : {}),
      ...(organism.lightMetabolism !== undefined ? { lightMetabolism: organism.lightMetabolism } : {}),
    };
    for (const globId of organism.memberGlobIds) overrides.set(globId, override);
  }
  if (overrides.size === 0) return lecaCandidates;
  return lecaCandidates.map((c) => {
    const override = overrides.get(c.globId);
    return override ? { ...c, ...override } : c;
  });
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
    return {
      ...organism,
      parentIds: claimedFrom.parentIds,
      generation,
      ...(claimedFrom.compatibilityAllele !== undefined ? { compatibilityAllele: claimedFrom.compatibilityAllele } : {}),
      ...(claimedFrom.lightMetabolism !== undefined ? { lightMetabolism: claimedFrom.lightMetabolism } : {}),
    };
  });

  // Every genuine, still-unassigned root (never a claimed offspring,
  // which already got its real inherited values just above) gets one
  // real compatibilityAllele + lightMetabolism, same deterministic
  // (rootSeed, own stable id) hash as leca.ts's own original-niche
  // assignment -- see assignRootGenetics's own doc comment.
  const genesAssigned = assignRootGenetics(claimedOrganisms, rng.seed);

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
  for (const organism of genesAssigned) {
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

    const augmentedLecaCandidates = withOrganismGenetics(lecaCandidates, parentA, parentB);
    const offspring = produceOffspring(candidate, field, augmentedLecaCandidates, {
      placement: "offset-past-winner",
      genetics: {
        rng: rng.child(`lineage-${tick}-${parentA.id}-${parentB.id}`),
        inheritance: "discrete",
        compatibilityAlleleSpaceSize: COMPATIBILITY_ALLELE_SPACE_SIZE,
      },
    });
    const ownChannels = offspring.coreSystem === "A" ? SYSTEM_A_CHANNELS : SYSTEM_B_CHANNELS;
    injectSeed(field, offspring.x, offspring.y, ownChannels, offspring.size * SEED_YIELD_PER_SIZE);

    newSeeds.push({
      id: nextSeedId++,
      parentIds: [parentA.id, parentB.id],
      x: offspring.x,
      y: offspring.y,
      plantedAtTick: tick,
      ...(offspring.compatibilityAllele !== undefined ? { compatibilityAllele: offspring.compatibilityAllele } : {}),
      ...(offspring.lightMetabolism !== undefined ? { lightMetabolism: offspring.lightMetabolism } : {}),
    });
  }

  const finalOrganisms = genesAssigned.map((organism) => {
    const newEnergy = energyDebits.get(organism.id);
    return newEnergy === undefined ? organism : { ...organism, energy: Math.max(0, newEnergy) };
  });

  return {
    population: { organisms: finalOrganisms, nextId: population.nextId },
    lineage: { pendingSeeds: [...survivingSeeds, ...newSeeds], nextSeedId },
  };
}
