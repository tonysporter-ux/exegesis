/**
 * Foraging tradition — wiring foragingStrategy.ts's trial-and-error
 * proof case into actual Npcs via Knot, exactly mirroring
 * heredityBelief.ts's and ecologyBelief.ts's own split between a
 * standalone proof-case module and its Npc-wiring module (see this
 * project's docs/ARCHITECTURE.md for both precedents).
 *
 * `currentForagingBelief` is a pure, on-demand projection of an Npc's
 * own `knot.events` -- never cached, same discipline as
 * `currentHeredityBelief`/`currentEcologyBelief`/`computeDisposition`.
 * Folding a knot's foraging-attempt events is a cheap, single O(n) pass
 * (same cost class as heredityBelief.ts's BIC computation, nothing like
 * ecologyBelief.ts's expensive grid search), so there is no checkpoint/
 * caller-scheduled split here -- every read recomputes from scratch,
 * same as heredityBelief.ts. It takes `statusWeight` as an explicit
 * parameter (see foragingStrategy.ts's `summarizeForagingObservations`)
 * rather than defaulting it silently -- how much an NPC weighs signal
 * value against energy is a real, stated free parameter of THIS NPC's
 * belief, not a hidden constant.
 *
 * `attemptImitation` is the one genuinely new shape of function in this
 * module: every prior belief-wiring function (`recordHeredityObservation`,
 * `recordEcologyObservation`) only ever recorded what ONE Npc itself
 * witnessed about the world. This is the first function where one Npc's
 * recorded state is read in order to change ANOTHER Npc's recorded
 * state -- the actual, minimal mechanism of a tradition transmitted by
 * observation and imitation rather than genetics (geneticInference.ts)
 * or individual inference alone (ecologyInference.ts). It deliberately
 * uses no language or symbolic content: the pupil witnesses only the
 * teacher's CURRENT dominant target and that target's current energy
 * AND signal estimates -- not the teacher's reasoning, not its full
 * history, not anything requiring the still-stubbed language/ layer
 * (see npc/index.ts's and heredityBelief.ts's own headers on what
 * remains deliberately stub).
 *
 * What this deliberately does NOT do, stated plainly: it does not
 * decide WHICH Npcs encounter which other Npcs, how often, or with what
 * probability of actually noticing -- there is still no live simulation
 * loop or location/settlement substrate (same already-flagged gap
 * heredityBelief.ts's header names). A caller decides who meets whom
 * and calls `attemptImitation` for that pair; this module only
 * implements what happens to belief once an encounter occurs.
 *
 * An honest, re-checked finding about what the FIRST increment's
 * mechanic does and does NOT establish (see /tmp verification scripts,
 * not part of this repo): foragingStrategy.ts's header describes an
 * illustrative standalone sweep where equal-value targets plus
 * imitation produced dramatic, near-unanimous per-group lock-in. That
 * sweep's imitation step directly BLENDED belief estimates each
 * encounter (an unweighted, undiluted average), unlike this module's
 * actual, stated convention -- an imitated belief folds in as exactly
 * ONE ordinary observation, diluted by however much personal experience
 * the pupil already has. Re-run end-to-end through THESE real,
 * committed functions (not the illustrative script), with a properly
 * powered comparison (24 seeds per condition, paired mean difference +
 * SE, not a small-sample eyeball check -- the same discipline this
 * project's RNG-bug retraction established), pairwise payoff-biased
 * imitation at this weighting did NOT produce a statistically
 * distinguishable group-level imbalance from no-imitation at all (mean
 * imbalance 4.83 vs 4.17 across 24 seeds each, t ~= 0.64 -- not
 * significant). This is consistent with a real, named result in
 * cultural-evolution theory, not a defect: Rogers' (1988) paradox shows
 * unbiased one-on-one social learning does not generally outperform or
 * out-converge individual learning alone; the standard resolution in
 * that literature is CONFORMIST (frequency-dependent -- copy what
 * several neighbors are doing, weighted toward the majority)
 * transmission, which this module does not implement. `attemptImitation`
 * as built is a real, correctly-working instance of PAYOFF-BIASED
 * transmission (Boyd & Richerson's taxonomy: copy whoever appears to be
 * doing better) -- that part is genuinely tested and true. The
 * separate, larger claim that a population of NPCs will reliably split
 * into different persistent traditions from this mechanic alone is NOT
 * established and is not asserted by this module's tests; a conformist
 * transmission mode is the grounded next increment if that
 * population-level claim is wanted, not a tuning tweak to this one.
 */

import type { Knot, KnotEvent, Npc } from "@core/types";
import { recordEvent } from "@knot/index";
import type { RngStream } from "@core/rng";
import {
  summarizeForagingObservations,
  type ExploitationTarget,
  type ForagingAttemptOutcome,
  type ForagingBelief,
  type ForagingObservation,
} from "./foragingStrategy";

/** `KnotEvent.kind` recorded for every foraging attempt an Npc's belief
 * is updated from, whether personal or imitated. */
export const FORAGING_ATTEMPT_OBSERVED_EVENT_KIND = "foraging-attempt-observed";

/** `KnotEvent.kind` recorded only when the Npc's own dominant target
 * changes identity as a result of a new observation. */
export const FORAGING_STRATEGY_SHIFT_EVENT_KIND = "foraging-strategy-shift";

/** `KnotEvent.kind` recorded on the PUPIL's knot for every encounter
 * that actually results in imitation (not recorded when the random
 * draw or a teacher with no belief yet means nothing was copied -- see
 * this module's header and `attemptImitation`'s own doc comment). */
export const FORAGING_IMITATION_EVENT_KIND = "foraging-imitation";

export interface ForagingStrategyShiftDetail {
  readonly from: ExploitationTarget | undefined;
  readonly to: ExploitationTarget | undefined;
}

export interface ForagingImitationDetail {
  readonly teacherId: string;
  readonly imitatedTarget: ExploitationTarget;
  /** True if the copied target was flipped from the teacher's actual
   * dominant target -- imperfect transmission, a real, documented
   * feature of animal traditions (drift between groups copying the
   * same original behavior), not an error condition. */
  readonly misimitated: boolean;
}

function isForagingObservation(detail: unknown): detail is ForagingObservation {
  if (typeof detail !== "object" || detail === null) return false;
  const d = detail as Record<string, unknown>;
  if ((d.target !== "plant" && d.target !== "prey") || (d.source !== "personal" && d.source !== "imitated")) return false;
  if (typeof d.outcome !== "object" || d.outcome === null) return false;
  const outcome = d.outcome as Record<string, unknown>;
  return typeof outcome.energyReward === "number" && typeof outcome.signalValue === "number";
}

function witnessedForagingObservations(knot: Knot): ForagingObservation[] {
  const observations: ForagingObservation[] = [];
  for (const event of knot.events) {
    if (event.kind !== FORAGING_ATTEMPT_OBSERVED_EVENT_KIND) continue;
    if (isForagingObservation(event.detail)) observations.push(event.detail);
  }
  return observations;
}

/**
 * The Npc's current foraging belief, computed fresh from every
 * foraging-attempt event recorded in its knot (personal and imitated
 * alike), combined per `statusWeight` (see foragingStrategy.ts's
 * `summarizeForagingObservations`). Pure: reads `npc.knot`, computes
 * nothing about the world, mutates nothing.
 */
export function currentForagingBelief(npc: Npc, statusWeight: number): ForagingBelief {
  return summarizeForagingObservations(witnessedForagingObservations(npc.knot), statusWeight);
}

/** Shared by `recordForagingAttempt` and `attemptImitation`: records one
 * observation unconditionally, then records a separate
 * `foraging-strategy-shift` event only if the Npc's dominant target
 * identity actually changed as a result -- mirrors
 * `recordHeredityObservation`'s and `updateDisposition`'s own
 * before/after-compare-then-record pattern exactly. */
function recordObservationAndShift<N extends Npc>(
  npc: N,
  observation: ForagingObservation,
  statusWeight: number,
  at: number,
): N {
  const before = currentForagingBelief(npc, statusWeight);
  const observedEvent: KnotEvent = {
    at,
    kind: FORAGING_ATTEMPT_OBSERVED_EVENT_KIND,
    participants: [npc.id],
    detail: observation,
  };
  const afterObservation: N = { ...npc, knot: recordEvent(npc.knot, observedEvent) };

  const after = currentForagingBelief(afterObservation, statusWeight);
  if (before.dominant === after.dominant) return afterObservation;

  const detail: ForagingStrategyShiftDetail = { from: before.dominant, to: after.dominant };
  const shiftEvent: KnotEvent = { at, kind: FORAGING_STRATEGY_SHIFT_EVENT_KIND, participants: [npc.id], detail };
  return { ...afterObservation, knot: recordEvent(afterObservation.knot, shiftEvent) };
}

/**
 * Records one personal, lived foraging attempt and its real outcome
 * (the caller already ran `simulateForagingAttempt` or otherwise has a
 * real outcome in hand -- this function only updates belief from it,
 * same division of labor as `recordHeredityObservation` taking an
 * already-computed `BreedingObservation`).
 */
export function recordForagingAttempt<N extends Npc>(
  npc: N,
  target: ExploitationTarget,
  outcome: ForagingAttemptOutcome,
  statusWeight: number,
  at: number,
): N {
  return recordObservationAndShift(npc, { target, outcome, source: "personal" }, statusWeight, at);
}

export interface ImitationOptions {
  /** Probability this encounter results in imitation at all (a contact/
   * attention stand-in -- not every encounter leads to copying). */
  readonly probability: number;
  /** Probability the copied target is flipped from the teacher's actual
   * dominant target -- imperfect transmission. */
  readonly misimitationProbability: number;
}

/**
 * One Npc (`pupil`) encounters another (`teacher`) and may copy the
 * teacher's current best-known target, with no symbolic communication
 * involved (see this module's header). If the teacher has no belief
 * yet (nothing to copy), or the random draw says this encounter does
 * not result in imitation, `pupil` is returned completely unchanged
 * with no event recorded at all -- only an actual transmission is a
 * recorded fact, mirroring how `chooseExploitationTarget`'s own private
 * randomness is never itself recorded, only the attempt it leads to.
 *
 * When imitation does happen, it is ALWAYS recorded via a
 * `foraging-imitation` event (a real, witnessed social event, whether
 * or not it goes on to change the pupil's preferred target), and the
 * teacher's reported energy AND signal estimates for the imitated
 * target are BOTH folded into the pupil's own foraging-observation
 * history as a single ordinary "imitated" observation (see
 * `summarizeForagingObservations`'s header for why personal and
 * imitated observations are weighted identically) -- which may, in
 * turn, also trigger a `foraging-strategy-shift` event exactly as a
 * personal trial would. `statusWeight` is the PUPIL's own -- a teacher
 * and a pupil can weigh prestige differently; only the pupil's own
 * weighting decides what it does with what it copies.
 */
export function attemptImitation<N extends Npc>(
  pupil: N,
  teacher: Npc,
  options: ImitationOptions,
  statusWeight: number,
  rng: RngStream,
  at: number,
): N {
  const teacherBelief = currentForagingBelief(teacher, statusWeight);
  if (teacherBelief.dominant === undefined) return pupil;
  if (rng.next() >= options.probability) return pupil;

  const misimitated = rng.next() < options.misimitationProbability;
  const imitatedTarget: ExploitationTarget = misimitated
    ? teacherBelief.dominant === "plant"
      ? "prey"
      : "plant"
    : teacherBelief.dominant;
  const imitatedOutcome: ForagingAttemptOutcome = {
    energyReward: teacherBelief.estimate[teacherBelief.dominant],
    signalValue: teacherBelief.signalEstimate[teacherBelief.dominant],
  };

  const imitationDetail: ForagingImitationDetail = { teacherId: teacher.id, imitatedTarget, misimitated };
  const imitationEvent: KnotEvent = {
    at,
    kind: FORAGING_IMITATION_EVENT_KIND,
    participants: [pupil.id, teacher.id],
    detail: imitationDetail,
  };
  const afterImitationEvent: N = { ...pupil, knot: recordEvent(pupil.knot, imitationEvent) };

  return recordObservationAndShift(
    afterImitationEvent,
    { target: imitatedTarget, outcome: imitatedOutcome, source: "imitated" },
    statusWeight,
    at,
  );
}
