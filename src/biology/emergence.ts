/**
 * Emergent drives: the user's own framing after sapience was built --
 * "once the entities have the biological ability for abstract thought,
 * we have to see if they develop it and in what ways... by seeing how
 * they interact with each other and their environment." computeDrive
 * (drives.ts) answers "which way does this organism's own needs point
 * it right now" for one still snapshot; this module is what was
 * explicitly left undone when drives.ts shipped -- an actual
 * multi-tick loop that lets a drive accumulate into real movement,
 * real changing organism membership (via proximity, same rule
 * multicellular.ts/sexual-reproduction.ts already use), and real
 * reproduction, so which drive dominates for an organism can be
 * checked against what actually happens to it.
 *
 * Each tick, for every organism with >=2 members:
 *   1. computeDrive gives a direction (not a physically-calibrated
 *      speed -- see DRIVE_STEP_SIZE below).
 *   2. Every member glob of that organism is translated the same
 *      fixed distance in that direction (toroidal wrap), as one rigid
 *      body -- an organism's own internal member geometry is not
 *      independently reshaped by this loop.
 *   3. Organism membership is then recomputed from scratch via
 *      groupIntoOrganisms on the NEW positions -- merges and splits
 *      are a real, emergent consequence of movement, not scripted.
 *   4. findSexualReproductionCandidates is checked on the new
 *      positions; if any real candidate pair exists, exactly one
 *      reproduction event runs via the same already-tested
 *      produceOffspring/feedbackOffspring machinery sapience.ts uses
 *      (one per tick, "offset-past-winner" placement -- same
 *      precedent, not a new choice made here).
 *
 * Two deliberate, honestly-scoped limits on what does NOT change
 * across ticks, so this module doesn't repeat the IAS-grounded-
 * genetics mistake of treating a synthetic position as if real
 * detection logic still applies to it (see ARCHITECTURE.md):
 *
 *  - A glob's size, stability, dominantChannel and LECA coreSystem are
 *    carried forward FIXED as it moves. They are not re-derived from
 *    the frozen real channel grid at the glob's new position each
 *    tick. The channel grid itself is never re-simulated (no Gray-
 *    Scott stepping happens here), so re-running the real elevation/
 *    friction-based LUCA/LECA detection against an arbitrary moved
 *    position is exactly the kind of "is a synthetic position real"
 *    question the channel-patch.ts investigation already found
 *    fragile and inconclusive. Only sustenance's gradient READ is
 *    live (it just samples whatever the frozen grid holds at the
 *    glob's current cell, which requires no detection logic, only
 *    finite differences) -- an organism's identity is fixed, but what
 *    it's standing on is genuinely re-sampled each tick.
 *  - An offspring glob's coreSystem/dominantChannel/size/stability are
 *    whatever produceOffspring derived at the moment of its creation,
 *    permanently -- the same precedent reproduction.ts itself already
 *    set (an AugmentedField has no channels for an offspring's traits
 *    to be re-checked against in the first place).
 *
 * What this does NOT do: let an organism's channel-affinity identity
 * drift as it migrates into different real territory. That's a
 * plausible next layer (re-deriving coreSystem for ORIGINAL, non-
 * offspring globs via findLucaCandidateNiches/findLecaCandidateNiches
 * against their new position each tick), explicitly not attempted
 * here -- a separate, riskier extension, not a precondition for
 * observing whether drives produce divergent real outcomes at all.
 *
 * liveField (opt-in, `liveField` option): a documented follow-up to the
 * question of whether drives are genuinely emergent from the IAS's own
 * continuous process, or just a formula read off a frozen snapshot of
 * it. Default behavior (liveField omitted) still freezes the channel
 * grid forever at generation time, exactly as before -- this option
 * instead advances the SAME real Gray-Scott state one more genuine
 * timestep per emergence tick (via generateOriginField's `keepLive`
 * handle) and reads sustenance off whatever that live state currently
 * holds. It does not yet let organisms perturb the field back (no
 * consumption/depletion mechanic) -- that would be the next, riskier
 * step, closer in shape to the channel-patch.ts failure modes
 * (ARCHITECTURE.md). This step alone only asks: does a genuinely moving
 * field change the sustenance signal versus a frozen one?
 *
 * MASS_INERTIA (opt-in, `massInertia` option): a documented follow-up
 * to a real gap found by running the default (flat-speed) behavior
 * out past its original 150-tick survey (docs/ARCHITECTURE.md,
 * "Correction" section) -- nothing in the flat-speed design ever
 * reaches a stable multi-organism configuration, because a pursuing
 * organism's own encounter *reach* grows with its accreted mass while
 * its *speed* does not, so it only ever gets structurally easier for
 * it to keep catching whatever it's chasing. `massInertia` makes an
 * organism's own already-computed radius govern its speed too, not
 * just its reach: bigger organisms move slower
 * (DRIVE_STEP_SIZE / organismRadius), using the exact same radius
 * formula findSexualReproductionCandidates/produceOffspring already
 * use, at the organism level instead of the per-niche level. This
 * does not touch direction (still computeDrive's own, unchanged) or
 * the real encounter-range threshold itself (reproduction eligibility
 * is untouched) -- only how fast an organism's own growing mass lets
 * it act on the direction it already wants to move in.
 */

import type { FieldChannelName, IndividuatedGlob, OriginField } from "@core/types";
import type { LiveFieldState } from "@ias/index";
import { computeDrive, type DriveOptions } from "./drives";
import { findLecaCandidateNiches, type LecaCandidateNiche } from "./leca";
import { findLucaCandidateNiches } from "./luca";
import {
  feedbackOffspring,
  produceOffspring,
  type AugmentedField,
  type ProduceOffspringOptions,
} from "./reproduction";
import { findSexualReproductionCandidates, groupIntoOrganisms } from "./sexual-reproduction";
import { PROXIMITY_RADII_MULTIPLIER, toroidalDistance } from "./multicellular";
import {
  expandToConnectedComponent,
  findMutualTriangle,
  pairKey,
  stepPhysics,
  type PhysicsBody,
  type PhysicsStepOptions,
} from "./physics";

/** Cells moved per tick, in the drive's own unit direction. A drive's
 * raw magnitude mixes quantities with no shared physical unit (a
 * channel-concentration gradient, a 0-1 restlessness scalar, a size
 * ratio), so treating the magnitude itself as "cells per tick" would
 * invent a conversion rate nothing in this project derives. Direction
 * is trustworthy (it's built entirely from real, already-grounded
 * quantities); speed is not, so this is a flat, honestly-undeeded
 * free parameter -- a deliberately modest choice, not a derived one. */
export const DRIVE_STEP_SIZE = 1;

/** Same empirical-justification bar as SAPIENCE_GENERATION_CAP, set
 * from a real 103-seed sweep (docs/ARCHITECTURE.md): organism COUNT
 * (not position -- see module comment) stops changing by tick 139 at
 * the 99th percentile across real seeds (median 33, 90th percentile
 * 85), so 150 covers the overwhelming majority of real trajectories to
 * a genuine stop, not a cap-censored snapshot. A lone surviving
 * organism's position keeps drifting indefinitely under its own
 * residual drive (nothing in this project stops that), so "still
 * moving at the cap" is expected and does not mean the count itself
 * hasn't settled. */
export const EMERGENCE_TICK_CAP = 150;

export type DriveKind = "sustenance" | "integrity" | "social" | "light";

export interface OrganismDriveSnapshot {
  readonly memberGlobIds: readonly number[];
  readonly drive: ReturnType<typeof computeDrive>;
}

export interface EmergenceTickSnapshot {
  readonly tick: number;
  readonly organismCount: number;
  readonly reproductionOccurred: boolean;
  /** Only present when `recordDrives` is passed -- the full per-
   * organism drive breakdown computed this tick, before movement, for
   * every organism present. Opt-in because it's a lot of data to carry
   * for a 150-tick, 103-seed survey where only aggregate counts are
   * needed; present when investigating a specific seed's actual
   * trajectory in detail. */
  readonly organismDrives?: readonly OrganismDriveSnapshot[];
  /** Only present when `recordGlobSnapshots` is passed -- the actual
   * `globs` array as it stands at the end of this tick (after
   * movement, reproduction, and crowdingDeath), the exact state the
   * next tick's own grouping reads from. For visualization/inspection
   * only -- not a reimplementation of the loop, a direct capture of
   * its real internal state, so it can't drift from what actually
   * ran. */
  readonly globSnapshot?: readonly IndividuatedGlob[];
  /** Only present when `recordGlobSnapshots` is passed -- the real
   * `lecaCandidates` as they stand at the end of this tick (same
   * sourcing discipline as globSnapshot: a direct capture of actual
   * internal state, grown only by feedbackOffspring over the run,
   * never reconstructed). Needed alongside globSnapshot to classify
   * organisms by morphotype.ts's own established categories
   * (A-dominant/B-dominant/mixed), since coreSystem lives on the LECA
   * record, not on IndividuatedGlob itself. */
  readonly lecaSnapshot?: readonly LecaCandidateNiche[];
}

export interface MutationEvent {
  readonly tick: number;
  readonly globId: number;
  readonly mutatedTraits: readonly string[];
}

export interface EmergenceResult {
  readonly startingOrganismCount: number;
  readonly finalOrganismCount: number;
  readonly ticksRun: number;
  readonly totalReproductions: number;
  /** How many member globs crowdingDeath has permanently removed over
   * the whole run. Always 0 when that option is off -- not optional,
   * so a result always honestly reports whether anything died. */
  readonly totalDeaths: number;
  /** Every discrete-genetics mutation event that actually fired across
   * the whole run, in order -- always present (empty when genetics is
   * off, or on in "blend" mode where a discrete mutation EVENT isn't a
   * well-defined thing; see Offspring.mutatedTraits's own doc comment
   * for why this is tracked directly rather than inferred from trait
   * values after the fact). */
  readonly mutationEvents: readonly MutationEvent[];
  /** How many organism-ticks had each drive as the largest-magnitude
   * component (a tick with 2 organisms contributes up to 2 counts). A
   * tick where every component is exactly zero (no net drive at all)
   * contributes to none. */
  readonly dominantDriveCounts: Record<DriveKind, number>;
  readonly history: readonly EmergenceTickSnapshot[];
}

function countOrganisms(
  field: { resolution: number; height?: number; globs: readonly IndividuatedGlob[] },
  lecaCandidates: readonly LecaCandidateNiche[],
  compatibilityGate: boolean,
): number {
  return groupIntoOrganisms(field, lecaCandidates, { compatibilityGate }).filter((o) => o.memberGlobIds.length >= 2).length;
}

function dominantOf(drive: ReturnType<typeof computeDrive>): DriveKind | undefined {
  const mags: Record<DriveKind, number> = {
    sustenance: drive.components.sustenance?.magnitude ?? 0,
    integrity: drive.components.integrity.magnitude,
    social: drive.components.social.magnitude,
    light: drive.components.light?.magnitude ?? 0,
  };
  let best: DriveKind | undefined;
  for (const kind of ["sustenance", "integrity", "social", "light"] as const) {
    if (mags[kind] > 0 && (best === undefined || mags[kind] > mags[best])) best = kind;
  }
  return best;
}

/**
 * Runs the emergent-drives loop on a real OriginField for up to
 * `tickCap` ticks. The channel grid passed in (`originField.channels`)
 * is held fixed throughout -- it is read for sustenance and for a
 * reproduction event's own needs, never re-simulated or mutated.
 */
export interface SimulateEmergenceOptions {
  readonly tickCap?: number;
  /** Starting LECA candidates to use instead of deriving them fresh
   * from the field's own real channels -- same optional-with-real-
   * default pattern findSexualReproductionCandidates already uses.
   * Exists so a synthetic test fixture (flat/zero channels, which
   * would never pass real LUCA/LECA elevation detection) can still
   * supply an explicit starting identity for each glob, without this
   * function silently also accepting a position that real detection
   * would never have produced on its own in ordinary use. */
  readonly lecaCandidates?: readonly LecaCandidateNiche[];
  /** When true, each tick's snapshot carries a full per-organism drive
   * breakdown (see OrganismDriveSnapshot). Off by default -- a 150-
   * tick, 103-seed survey has no use for this much detail per tick;
   * on when investigating one specific seed's real trajectory. */
  readonly recordDrives?: boolean;
  /** When true, each tick's snapshot carries the real `globs` array as
   * it stands at the end of that tick (see EmergenceTickSnapshot's
   * `globSnapshot` doc comment). Off by default for the same reason as
   * `recordDrives` -- a lot of data per tick, only wanted when
   * visualizing/inspecting one specific seed's real trajectory. */
  readonly recordGlobSnapshots?: boolean;
  /** When true, an organism's effective per-tick step is
   * DRIVE_STEP_SIZE / max(organismRadius, 1) instead of a flat
   * DRIVE_STEP_SIZE for everyone -- see MASS_INERTIA note below.
   * Default false: every result and survey documented above this
   * option's own addition used the flat-speed behavior, and changing
   * the default would silently invalidate those numbers. This is a
   * genuinely separate mechanism to compare against the documented
   * baseline, not a replacement for it. */
  readonly massInertia?: boolean;
  /** When supplied (e.g. `generateOriginField({..., keepLive: true}).live`),
   * sustenance is read off the REAL, still-evolving Gray-Scott field --
   * one more genuine timestep per emergence tick -- instead of the frozen
   * snapshot `originField.channels` holds forever. Off by default: every
   * result and survey documented above this option's own addition used
   * the frozen-channel behavior, and changing the default would silently
   * invalidate those numbers. See generateOriginField's `keepLive` doc
   * comment for why stepping this field further is safe (it's the same
   * already-settled state PERSISTENCE_CHECK_STEPS already proves stable
   * for 500 more real steps, not a new, untested kind of perturbation). */
  readonly liveField?: LiveFieldState;
  /** When true, social's repulsion/attraction strengthens as a
   * candidate pair actually closes in, instead of staying flat the
   * whole time they're in real encounter range -- see
   * drives.ts's DriveOptions.closenessScaledSocial for the full
   * rationale (the diagnosed structural cause both massInertia and
   * liveField only ever delayed, never fixed). Default false, same
   * reasoning as every other opt-in option here: preserves every
   * previously-documented baseline number unchanged. */
  readonly closenessScaledSocial?: boolean;
  /** When true, both the social drive AND this tick's own reproduction
   * trigger use sexual-reproduction.ts's `aggregateReach` candidacy
   * check (organism aggregate centroid/size) instead of the default
   * per-member-niche-pair closest-approach check -- the second
   * structural fix attempt, independent of `closenessScaledSocial`.
   * See FindCandidatesOptions.aggregateReach's own doc comment.
   * Default false, same reasoning as every other opt-in option here. */
  readonly aggregateReach?: boolean;
  /** Game-of-Life-inspired: NOT a birth rule (this project already has
   * one, produceOffspring) -- the thing GoL actually has that nothing
   * in this codebase ever has had is DEATH. Every rung, every
   * accretion step in this file, is append-only; nothing has ever
   * removed a member. Both structural fix attempts above (closeness-
   * scaled social, aggregateReach) hit the same wall for that reason:
   * reproduction fires every tick forever because nothing ever
   * shrinks anything.
   * When true, applies literally Conway's own survival rule (not a
   * value derived from this project's data -- an explicitly borrowed
   * external rule, since that's what was asked for) to every member
   * glob each tick: count same-organism neighbors within the real
   * proximity threshold groupIntoOrganisms itself already uses
   * (PROXIMITY_RADII_MULTIPLIER) -- below crowdingDeathMin or above
   * crowdingDeathMax and the member glob is permanently removed from
   * the field. Default false (whole mechanism off).
   *
   * IMPORTANT: the window defaults are NOT literal Conway (2/3).
   * Literal GoL's min=2 was tried first and is catastrophic here --
   * empirically verified (not assumed) to kill every ordinary fresh
   * 2-member organism within 1-2 ticks on every real seed tried,
   * because each member of a normal small organism has exactly 1
   * same-organism neighbor, which is "underpopulation" under literal
   * GoL but is this system's normal minimal unit (organisms are
   * formed by proximity grouping in the first place, so GoL's literal
   * 8-neighbor-grid thresholds don't transplant onto a system whose
   * typical neighbor counts start at 1). See ARCHITECTURE.md's "Game
   * of Life" entry for the full empirical derivation (neighbor-count
   * distribution survey, max-threshold sweep). */
  readonly crowdingDeath?: boolean;
  /** Lower bound of the crowding-death survival window (same-organism
   * neighbor count). Default 0 -- effectively disables underpopulation
   * death, empirically derived (see crowdingDeath's own doc comment
   * and ARCHITECTURE.md): literal GoL's 2 was tried and is
   * catastrophic for this system's typical neighbor-count scale. */
  readonly crowdingDeathMin?: number;
  /** Upper bound of the crowding-death survival window (same-organism
   * neighbor count). Default 3, literal GoL's value -- unlike min,
   * this one WAS empirically swept (3, 5, 8, 12, 20 on a 25-seed
   * subset) and 3 gave the best persistence rate of those tried, so
   * the literal GoL number survives here on its own empirical merit,
   * not by unexamined transplant. See ARCHITECTURE.md. */
  readonly crowdingDeathMax?: number;
  /** When set, every reproduction event in this run uses
   * produceOffspring's real genetics (see its own doc comment for
   * "blend" vs "discrete" -- "discrete" is the real, non-statistical
   * particulate inheritance; "blend" is kept only for backward
   * compatibility with pre-existing results). Omitted entirely by
   * default -- every previously-documented survey/test number in
   * ARCHITECTURE.md used the fully deterministic average/larger-wins
   * default, so this is the first time any randomness enters this
   * loop at all.
   * IMPORTANT: `rng` here is the ROOT stream for the whole run, not
   * reused directly for every tick's reproduction event. RngStream's
   * own `.child(label)` is pure -- the same label from the same parent
   * always derives the identical child stream (see core/rng.ts) -- so
   * reusing one stream across many ticks with the same internal labels
   * ("size-source", etc.) would make every reproduction event in the
   * whole run draw the exact same "random" outcome, which would be
   * fake variation, not real genetics. Each tick instead derives its
   * own `rng.child(\`tick-${tick}\`)` before calling produceOffspring,
   * so distinct ticks get genuinely distinct, still fully
   * seed-reproducible draws. */
  readonly genetics?: NonNullable<ProduceOffspringOptions["genetics"]>;
  /** Default false (unchanged pre-existing behavior): when multiple
   * organism pairs are BOTH within real encounter range in the same
   * tick, only `candidates[0]` ever reproduces -- found directly by
   * reading the code, not assumed. That index isn't sorted by
   * distance, fitness, or anything biologically meaningful; it's
   * whatever order `groupIntoOrganisms`'s union-find happens to
   * produce that tick. Every other eligible pair is silently skipped
   * for that tick, not "didn't encounter," just never simulated --
   * a real event collapsed to an arbitrary single pick, the same
   * category of problem as the blend-inheritance issue (a shortcut
   * standing in for a real process), just not a statistical one.
   * When true, ALL non-overlapping eligible pairs reproduce in the
   * same tick: processed nearest-distance-first (the one grounded,
   * non-arbitrary ordering available -- real candidate.distance, not
   * array position), and an organism that has already reproduced once
   * this tick is skipped for the rest of the tick (an organism
   * reproducing with two different partners in the same instant isn't
   * modeled -- no basis in this project's data for that, so it's left
   * out rather than invented). */
  readonly allowMultipleReproductionsPerTick?: boolean;
  /** EXPERIMENTAL, default false (unchanged production behavior): two
   * touching globs only merge into one organism if their
   * `compatibilityAllele`s actually match, instead of merging on
   * proximity alone -- see groupIntoOrganisms's own
   * GroupIntoOrganismsOptions doc comment and leca.ts's
   * LecaCandidateNiche.compatibilityAllele doc comment for the full
   * rationale. Passed through unchanged to every groupIntoOrganisms
   * call this function makes in a given run (the main per-tick
   * grouping and the post-reproduction check alike), so organism
   * identity is computed consistently within one simulation. Requires
   * the supplied/derived lecaCandidates to actually carry
   * compatibilityAllele data (see leca.ts's assignCompatibilityAlleles
   * and this module's genetics.compatibilityAlleleSpaceSize) --
   * without it, every member is still treated as compatible with
   * everything (see groupIntoOrganisms's own missing-data behavior),
   * so turning this on with no allele data is a complete no-op. */
  readonly compatibilityGate?: boolean;
  /** EXPERIMENTAL, default false (unchanged production behavior).
   * Replaces the discrete drive-based rigid-body movement AND
   * crowdingDeath's integer same-organism-neighbor-count cutoff --
   * for a subset of globs, not the whole population -- with
   * physics.ts's continuous pairwise forces (see that module's own
   * doc comment for the full rationale: a standalone prototype
   * confirmed directly, on real generated-world data, that the
   * discrete rules cannot be sensitive to a sub-threshold difference
   * in starting conditions, while a 3+-body mutually-coupled cluster
   * under continuous forces produces genuine deterministic chaos --
   * documented in ARCHITECTURE.md's physics-prototype entry).
   *
   * HOW THE HYBRID WORKS, every tick, when this is on:
   *  1. A glob is "promoted" to physics-governed state the first time
   *     it is part of a real mutual triangle (findMutualTriangle --
   *     NOT mere connectivity; a chain doesn't qualify, see that
   *     function's own doc comment for why) OR the first time it
   *     drifts into encounter range of an already-promoted glob
   *     (expandToConnectedComponent) -- the latter is not optional:
   *     a promoted cluster must stay closed under physical adjacency,
   *     or the simulation becomes incoherent (a promoted body's
   *     forces would ignore a real adjacent mass, and vice versa).
   *  2. Promotion is STICKY -- once promoted, a glob is never demoted
   *     back to discrete rules, even if its cluster later fragments
   *     down to 1-2 members. This is a real, flagged design choice,
   *     not an obviously-correct default: the alternative (demoting
   *     on fragmentation) is equally defensible and would produce
   *     different results. Chosen here for determinism-of-mechanism
   *     simplicity (a glob's governing rule set is a one-way function
   *     of its history, never flip-flopping tick to tick) and because
   *     two-body systems are confirmed non-chaotic anyway (see
   *     physics.ts), so there's little behavioral cost to leaving a
   *     fragmented pair under physics rather than routing it back
   *     through a second, different rule set.
   *  3. A promoted glob's movement and death are governed ENTIRELY by
   *     stepPhysics (continuous forces, continuous stress-based
   *     rupture) -- it is excluded from the discrete drive/movement
   *     loop and from crowdingDeath's neighbor-count check for the
   *     rest of the run. It still participates normally in
   *     groupIntoOrganisms (organism identity/counting,
   *     compatibilityGate) and in reproduction eligibility --
   *     physics replaces movement and death ONLY, not genetics or
   *     organism bookkeeping.
   *  4. An offspring born from a reproduction event where EITHER
   *     parent is already promoted is itself promoted immediately
   *     (starting at rest, zero accumulated stress) -- it is
   *     physically adjacent to its promoted parent by construction
   *     (offset-past-winner placement), so leaving it as a discrete
   *     glob sitting inside a dense physics cluster would be the same
   *     incoherence (2) exists to prevent. An offspring of two
   *     discrete parents stays discrete, unchanged default behavior.
   *  5. `totalDeaths` counts physics ruptures exactly like
   *     crowdingDeath removals -- both are "a member glob permanently
   *     removed," the same thing `totalDeaths`'s own doc comment
   *     already promises to report honestly.
   *  6. STAGE 3 (compatibilityGate interaction): when `compatibilityGate`
   *     is also on, two promoted bodies whose compatibilityAlleles are
   *     both defined and differ -- i.e. exactly the pairs
   *     groupIntoOrganisms already refuses to union -- are passed to
   *     stepPhysics as `incompatiblePairs`, which withholds the
   *     ordinary cohesion pull between them (see physics.ts's doc
   *     comment on that option: this is a forced consequence of what
   *     the gate already means, not a new free parameter, since
   *     applying "these two want to stick together" forces to a pair
   *     the gate says do NOT recognize each other as one organism would
   *     directly contradict it). Ordinary overlap repulsion still
   *     applies regardless of compatibility (two physical bodies cannot
   *     occupy the same space whether or not they're genetically
   *     compatible), and `physicsOptions.incompatibilityRepulsion`
   *     (default 0, unchanged behavior) is available to layer active
   *     rejection on top of that once/if this project's own data
   *     justifies a nonzero value -- nothing computed so far does, so
   *     it is left at 0 here too, not given a project-chosen default.
   *     A member glob with no compatibilityAllele at all (the ~1/3 of
   *     the population flagged as an open question in ARCHITECTURE.md)
   *     is, consistent with groupIntoOrganisms's own permissive
   *     default, never flagged incompatible with anything.
   *
   * `physicsOptions` passes through to every stepPhysics call this
   * run makes (NOT `resolution`, which is always the real field's own
   * resolution) -- every constant in there is an undemonstrated free
   * parameter (see physics.ts), not yet calibrated against this
   * project's own data the way crowdingDeathMax was. */
  readonly physicsMode?: boolean;
  readonly physicsOptions?: Omit<PhysicsStepOptions, "resolution">;
  /** EXPERIMENTAL, default undefined (off, unchanged behavior). Passed
   * through to every computeDrive call this run makes as
   * `DriveOptions.light` -- see that option's own doc comment and
   * drives.ts's computeLight for what it does -- EXCEPT its `tick`
   * field, which this function always overrides with the loop's own
   * current tick (so the day/night cycle actually advances tick by
   * tick; whatever `tick` value is passed in here is ignored). This is
   * a FIXED circular-orbit light model (constant `distanceToStar`),
   * not a live stepOrbits() integration re-run per tick -- see
   * LightOptions's own doc comment in drives.ts for why that's a
   * stated simplification, not an oversight. Only organisms with at
   * least one member carrying a `lightMetabolism` value (leca.ts) are
   * affected at all; everyone else's drive is byte-identical to a run
   * with this option omitted. */
  readonly light?: DriveOptions["light"];
}

/** Counts, for one member glob of an organism, how many OTHER members
 * of the SAME organism are within real proximity range of it -- the
 * exact same (radiusA+radiusB)*PROXIMITY_RADII_MULTIPLIER threshold
 * groupIntoOrganisms itself uses to decide organism membership in the
 * first place, not an invented new neighbor radius. */
function countSameOrganismNeighbors(
  glob: IndividuatedGlob,
  otherMemberIds: readonly number[],
  globById: ReadonlyMap<number, IndividuatedGlob>,
  resolution: number,
): number {
  const radiusSelf = Math.sqrt(glob.size / Math.PI);
  let count = 0;
  for (const otherId of otherMemberIds) {
    if (otherId === glob.id) continue;
    const other = globById.get(otherId);
    if (!other) continue;
    const radiusOther = Math.sqrt(other.size / Math.PI);
    const distance = toroidalDistance(glob.centroidX, glob.centroidY, other.centroidX, other.centroidY, resolution);
    if (distance <= (radiusSelf + radiusOther) * PROXIMITY_RADII_MULTIPLIER) count++;
  }
  return count;
}

/** organismRadius uses the same sqrt(totalSize / pi) formula
 * findSexualReproductionCandidates/produceOffspring already use for
 * radius, applied to an organism's summed member size -- not a new
 * notion of size, just the existing one read at the organism level
 * instead of the per-niche level those functions use it at. */
export function organismRadius(organism: { memberGlobIds: readonly number[] }, globById: ReadonlyMap<number, IndividuatedGlob>): number {
  let totalSize = 0;
  for (const id of organism.memberGlobIds) totalSize += globById.get(id)?.size ?? 0;
  return Math.sqrt(totalSize / Math.PI);
}

export function simulateEmergence(originField: OriginField, options: SimulateEmergenceOptions = {}): EmergenceResult {
  const tickCap = options.tickCap ?? EMERGENCE_TICK_CAP;
  const resolution = originField.resolution;
  let channels: Readonly<Record<FieldChannelName, Float64Array>> = options.liveField
    ? options.liveField.channels
    : originField.channels;

  let lecaCandidates: readonly LecaCandidateNiche[] =
    options.lecaCandidates ?? findLecaCandidateNiches(originField, findLucaCandidateNiches(originField));
  let globs: readonly IndividuatedGlob[] = originField.globs;

  const startingOrganismCount = countOrganisms({ resolution, globs }, lecaCandidates, options.compatibilityGate ?? false);
  let totalReproductions = 0;
  let totalDeaths = 0;
  const mutationEvents: MutationEvent[] = [];
  const dominantDriveCounts: Record<DriveKind, number> = { sustenance: 0, integrity: 0, social: 0, light: 0 };
  const history: EmergenceTickSnapshot[] = [];

  // physicsMode's own persistent state -- see SimulateEmergenceOptions.physicsMode's
  // doc comment for the full promotion/closure rationale. Both empty and
  // inert for the whole run when physicsMode is off.
  let promotedIds = new Set<number>();
  const physicsState = new Map<number, { vx: number; vy: number; stress: number }>();

  let tick = 0;
  for (; tick < tickCap; tick++) {
    if (options.liveField) {
      options.liveField.step();
      channels = options.liveField.channels;
    }

    if (options.physicsMode) {
      const bodies: PhysicsBody[] = globs.map((g) => ({
        id: g.id,
        x: g.centroidX,
        y: g.centroidY,
        size: g.size,
        ...(physicsState.get(g.id) ?? { vx: 0, vy: 0, stress: 0 }),
      }));
      const unpromoted = bodies.filter((b) => !promotedIds.has(b.id));
      const newTriangle = findMutualTriangle(unpromoted, resolution);
      const seeds = new Set(promotedIds);
      if (newTriangle) for (const id of newTriangle) seeds.add(id);
      promotedIds = new Set(expandToConnectedComponent(bodies, resolution, seeds));
      for (const id of promotedIds) {
        if (!physicsState.has(id)) physicsState.set(id, { vx: 0, vy: 0, stress: 0 });
      }
    }

    const proximityField = { resolution, globs };
    const organisms = groupIntoOrganisms(proximityField, lecaCandidates, { compatibilityGate: options.compatibilityGate ?? false }).filter((o) => o.memberGlobIds.length >= 2);
    if (organisms.length === 0 && promotedIds.size === 0) {
      // Physics-governed bodies can remain active (still colliding, still
      // ruptur-able) even in a tick where groupIntoOrganisms reports zero
      // 2+-member organisms (possible if compatibilityGate has fragmented
      // a physically-cohesive promoted cluster into several singleton
      // "organisms" by allele mismatch) -- so stopping here would
      // silently discard real, still-running physics dynamics. Only stop
      // when there is truly nothing left of either kind.
      history.push({ tick, organismCount: 0, reproductionOccurred: false });
      break;
    }

    const globById = new Map(globs.map((g) => [g.id, g]));
    const driveField = { resolution, globs, channels };
    const moved = new Map<number, { centroidX: number; centroidY: number }>();
    const organismDrives: OrganismDriveSnapshot[] = [];

    for (const organism of organisms) {
      // Physics-governed organisms are excluded from the discrete
      // drive/movement loop entirely -- their movement (and death) is
      // handled by stepPhysics below instead. Every member of one
      // groupIntoOrganisms-identified organism is either entirely
      // promoted or entirely not: organism membership itself requires
      // pairwise physical adjacency, and promotion's own closure rule
      // (expandToConnectedComponent, above) already covers every
      // adjacency in the field, so checking the first member is
      // sufficient, not a simplification that could be wrong partway
      // through this organism's own member list.
      if (promotedIds.has(organism.memberGlobIds[0]!)) continue;
      const drive = computeDrive(organism, driveField, lecaCandidates, {
        closenessScaledSocial: options.closenessScaledSocial ?? false,
        aggregateReach: options.aggregateReach ?? false,
        // `tick` is overridden to the loop's own current tick every
        // iteration, not read from whatever the caller passed in
        // options.light.tick -- without this, the day/night cycle
        // would be frozen at a single caller-chosen instant for the
        // entire run instead of actually advancing as ticks pass. The
        // caller's own `tick` field is therefore unused (and the type
        // still requires one only because it's shared with cosmos's
        // own InsolationOptions, which has no loop of its own).
        ...(options.light ? { light: { ...options.light, tick } } : {}),
      });
      if (options.recordDrives) organismDrives.push({ memberGlobIds: organism.memberGlobIds, drive });
      const dominant = dominantOf(drive);
      if (dominant) dominantDriveCounts[dominant]++;
      if (drive.magnitude === 0) continue;
      const ux = drive.dx / drive.magnitude;
      const uy = drive.dy / drive.magnitude;
      const stepSize = options.massInertia
        ? DRIVE_STEP_SIZE / Math.max(organismRadius(organism, globById), 1)
        : DRIVE_STEP_SIZE;
      for (const id of organism.memberGlobIds) {
        const g = globById.get(id);
        if (!g) continue;
        moved.set(id, {
          centroidX: (((g.centroidX + ux * stepSize) % resolution) + resolution) % resolution,
          centroidY: (((g.centroidY + uy * stepSize) % resolution) + resolution) % resolution,
        });
      }
    }

    globs = globs.map((g) => {
      const next = moved.get(g.id);
      return next ? { ...g, ...next } : g;
    });

    const movedField = { resolution, globs };
    const candidates = findSexualReproductionCandidates(
      movedField,
      lecaCandidates,
      options.aggregateReach ? { aggregateReach: true } : undefined,
    );
    let reproductionOccurred = false;
    const reproduceOne = (candidate: (typeof candidates)[number], rngLabel: string) => {
      const field = { resolution, globs };
      const offspring = produceOffspring(candidate, field, lecaCandidates, {
        placement: "offset-past-winner",
        ...(options.genetics
          ? { genetics: { ...options.genetics, rng: options.genetics.rng.child(rngLabel) } }
          : {}),
      });
      // feedbackOffspring's own doc comment guarantees the new glob's
      // id is max(existing ids) + 1 -- computed here, before the call,
      // from the pre-feedback `globs`, mirroring that documented rule
      // rather than guessing or re-deriving it a different way.
      const newGlobId = Math.max(...globs.map((g) => g.id)) + 1;
      const parentIsPromoted =
        promotedIds.has(candidate.organismA.memberGlobIds[0]!) || promotedIds.has(candidate.organismB.memberGlobIds[0]!);
      const fed = feedbackOffspring(field, lecaCandidates, offspring);
      globs = fed.field.globs;
      lecaCandidates = fed.lecaCandidates;
      totalReproductions++;
      reproductionOccurred = true;
      if (offspring.mutatedTraits && offspring.mutatedTraits.length > 0) {
        mutationEvents.push({ tick, globId: newGlobId, mutatedTraits: offspring.mutatedTraits });
      }
      // An offspring of an already-promoted parent is placed immediately
      // adjacent to it (offset-past-winner), so leaving the offspring
      // discrete would be the exact incoherence physicsMode's promotion
      // closure exists to prevent (see SimulateEmergenceOptions.physicsMode).
      // An offspring of two discrete parents is unaffected -- same
      // default behavior as when physicsMode is off.
      if (options.physicsMode && parentIsPromoted) {
        promotedIds.add(newGlobId);
        physicsState.set(newGlobId, { vx: 0, vy: 0, stress: 0 });
      }
    };

    if (options.allowMultipleReproductionsPerTick) {
      // Nearest-distance-first -- the one grounded, non-arbitrary
      // ordering available (real candidate.distance), not array
      // position. An organism already used this tick is skipped for
      // the rest of it (reproducing with two partners in the same
      // instant isn't modeled; no basis in this project's data for
      // that). Candidates were all computed from the SAME pre-
      // reproduction `movedField` above, so every organism reference
      // in them is still valid even as `globs` grows underneath --
      // reproduction only ever adds a glob, it never removes or
      // renumbers an existing one.
      const sorted = [...candidates].sort((a, b) => a.distance - b.distance);
      const usedOrganisms = new Set<string>();
      let eventIndex = 0;
      for (const candidate of sorted) {
        const keyA = [...candidate.organismA.memberGlobIds].sort((a, b) => a - b).join(",");
        const keyB = [...candidate.organismB.memberGlobIds].sort((a, b) => a - b).join(",");
        if (usedOrganisms.has(keyA) || usedOrganisms.has(keyB)) continue;
        usedOrganisms.add(keyA);
        usedOrganisms.add(keyB);
        // New label scheme (only reachable via this new opt-in path) --
        // the pre-existing `tick-${tick}` label (used below, unchanged)
        // is preserved exactly for the single-reproduction path so no
        // previously-computed genetics result silently shifts.
        reproduceOne(candidate, `tick-${tick}-event-${eventIndex}`);
        eventIndex++;
      }
    } else if (candidates.length > 0) {
      reproduceOne(candidates[0]!, `tick-${tick}`);
    }

    if (options.crowdingDeath) {
      const postReproField = { resolution, globs };
      const postReproOrganisms = groupIntoOrganisms(postReproField, lecaCandidates, {
        compatibilityGate: options.compatibilityGate ?? false,
      }).filter((o) => o.memberGlobIds.length >= 2 && !promotedIds.has(o.memberGlobIds[0]!));
      const postReproGlobById = new Map(globs.map((g) => [g.id, g]));
      const dead = new Set<number>();
      for (const organism of postReproOrganisms) {
        for (const id of organism.memberGlobIds) {
          const glob = postReproGlobById.get(id);
          if (!glob) continue;
          const neighbors = countSameOrganismNeighbors(glob, organism.memberGlobIds, postReproGlobById, resolution);
          const min = options.crowdingDeathMin ?? 0;
          const max = options.crowdingDeathMax ?? 3;
          if (neighbors < min || neighbors > max) dead.add(id);
        }
      }
      if (dead.size > 0) {
        globs = globs.filter((g) => !dead.has(g.id));
        lecaCandidates = lecaCandidates.filter((c) => !dead.has(c.globId));
        totalDeaths += dead.size;
      }
    }

    if (options.physicsMode && promotedIds.size > 0) {
      const globById2 = new Map(globs.map((g) => [g.id, g]));
      const physicsBodies: PhysicsBody[] = [];
      for (const id of promotedIds) {
        const g = globById2.get(id);
        if (!g) continue; // may have died to crowdingDeath above if it was somehow newly-promoted and also discrete-governed this tick; cannot actually happen given the homogeneity guarantee, kept as a defensive skip rather than a silent crash
        const state = physicsState.get(id) ?? { vx: 0, vy: 0, stress: 0 };
        physicsBodies.push({ id, x: g.centroidX, y: g.centroidY, size: g.size, ...state });
      }
      if (physicsBodies.length > 0) {
        let incompatiblePairs: ReadonlySet<string> | undefined;
        if (options.compatibilityGate) {
          const alleleById = new Map(lecaCandidates.map((c) => [c.globId, c.compatibilityAllele]));
          const flagged = new Set<string>();
          for (let i = 0; i < physicsBodies.length; i++) {
            const alleleA = alleleById.get(physicsBodies[i]!.id);
            if (alleleA === undefined) continue; // no-allele members are always compatible, same permissive default groupIntoOrganisms itself uses
            for (let j = i + 1; j < physicsBodies.length; j++) {
              const alleleB = alleleById.get(physicsBodies[j]!.id);
              if (alleleB === undefined || alleleA === alleleB) continue;
              flagged.add(pairKey(physicsBodies[i]!.id, physicsBodies[j]!.id));
            }
          }
          if (flagged.size > 0) incompatiblePairs = flagged;
        }
        // incompatiblePairs is recomputed fresh every tick above from current allele data, so it
        // always wins over any static incompatiblePairs set directly on physicsOptions (unlikely
        // to be supplied there in practice, but union'd rather than silently dropped just in case).
        const mergedIncompatible =
          incompatiblePairs || options.physicsOptions?.incompatiblePairs
            ? new Set([...(options.physicsOptions?.incompatiblePairs ?? []), ...(incompatiblePairs ?? [])])
            : undefined;
        const stepResult = stepPhysics(physicsBodies, {
          resolution,
          ...options.physicsOptions,
          ...(mergedIncompatible ? { incompatiblePairs: mergedIncompatible } : {}),
        });
        const resultById = new Map(stepResult.bodies.map((b) => [b.id, b]));
        globs = globs
          .filter((g) => !stepResult.ruptured.includes(g.id))
          .map((g) => {
            const updated = resultById.get(g.id);
            return updated ? { ...g, centroidX: updated.x, centroidY: updated.y } : g;
          });
        lecaCandidates = lecaCandidates.filter((c) => !stepResult.ruptured.includes(c.globId));
        for (const id of stepResult.ruptured) {
          promotedIds.delete(id);
          physicsState.delete(id);
        }
        for (const b of stepResult.bodies) physicsState.set(b.id, { vx: b.vx, vy: b.vy, stress: b.stress });
        totalDeaths += stepResult.ruptured.length;
      }
    }

    history.push({
      tick,
      organismCount: countOrganisms({ resolution, globs }, lecaCandidates, options.compatibilityGate ?? false),
      reproductionOccurred,
      ...(options.recordDrives ? { organismDrives } : {}),
      ...(options.recordGlobSnapshots ? { globSnapshot: globs, lecaSnapshot: lecaCandidates } : {}),
    });
  }

  return {
    startingOrganismCount,
    finalOrganismCount: countOrganisms({ resolution, globs }, lecaCandidates, options.compatibilityGate ?? false),
    ticksRun: tick,
    totalReproductions,
    totalDeaths,
    mutationEvents,
    dominantDriveCounts,
    history,
  };
}

// Re-exported only so callers/tests that want to inspect an
// intermediate AugmentedField shape (e.g. to feed back into
// computeDrive directly) don't need a separate import.
export type { AugmentedField };
