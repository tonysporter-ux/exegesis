/**
 * Heredity belief — wiring geneticInference.ts's reductionist-cognition
 * proof case into an actual Npc, not just a standalone module exercised
 * by tests.
 *
 * The design follows disposition.ts's own precedent closely, on
 * purpose: Knot is already defined (core/types.ts) as "the game's
 * objective record of one NPC's interactions" -- so a cross an NPC
 * actually witnessed (two parents' size/coreSystem, the resulting
 * offspring's coreSystem) is exactly the kind of fact Knot already
 * exists to hold, recorded via the same `recordEvent` every other real
 * NPC event in this project goes through. The NPC's BELIEF about which
 * inheritance mechanism is operating is then a computed, derived
 * read-out of that objective record -- not a second copy of the data
 * stored as mutable state that could drift out of sync with the knot
 * it's supposed to summarize. This mirrors Disposition exactly:
 * Disposition is a pure projection of an organism's real state,
 * recomputed on demand; HeredityBelief is a pure projection of an
 * Npc's real knot, recomputed on demand. Neither is cached.
 *
 * `recordHeredityObservation` mirrors `updateDisposition`'s own
 * before/after-compare-then-record pattern: append the objective
 * observation unconditionally (it happened, whether or not it changes
 * any belief), then record a SECOND, separate event only when the
 * best-supported hypothesis's identity actually changed as a result --
 * never on every observation, never on a magnitude threshold this
 * project has no basis for choosing. This is the NPC's belief visibly
 * updating in its own objective history: a real instance of
 * reductionist theorizing happening as an in-world act, not only as an
 * offline analysis this module's own tests run on synthetic data.
 *
 * What this deliberately does NOT do, stated plainly rather than
 * implied: it does not hook into any live simulation loop that decides
 * which NPCs witness which real-world crosses -- no such loop exists
 * yet (see npc/index.ts's own header: no Settlement/Location substrate,
 * simulateDay still a no-op). An NPC here is handed observations by a
 * caller that already has them (exactly how updateDisposition is
 * already handed an organism/drive it doesn't go looking for itself),
 * not autonomously deciding what to pay attention to in a world that
 * doesn't exist yet. Closing that gap is a separate, later increment.
 */

import type { Knot, KnotEvent, Npc } from "@core/types";
import { recordEvent } from "@knot/index";
import {
  inferInheritanceMechanism,
  type BreedingObservation,
  type InferredMechanism,
} from "./geneticInference";

/** `KnotEvent.kind` recorded for every witnessed cross, whether or not
 * it changes the NPC's belief. Exported so other code and tests can
 * recognize it without duplicating the string literal. */
export const HEREDITY_CROSS_OBSERVED_EVENT_KIND = "heredity-cross-observed";

/** `KnotEvent.kind` recorded only when the NPC's best-supported
 * hypothesis changes identity. */
export const HEREDITY_BELIEF_SHIFT_EVENT_KIND = "heredity-belief-shift";

export interface HeredityBeliefShiftDetail {
  /** `undefined` means "no belief yet" (not enough informative
   * evidence), same as DispositionShiftDetail treats a missing
   * dominant desire -- present-only, never a fake default. */
  readonly from: string | undefined;
  readonly to: string | undefined;
}

export interface HeredityBelief {
  /** Every cross this NPC has witnessed and recorded, informative or not. */
  readonly observationCount: number;
  /** Of those, how many actually disagree between parents -- only
   * these carry any information about which inheritance rule is
   * operating (see geneticInference.ts's own header). */
  readonly informativeCount: number;
  /** Absent until there is at least one informative cross: an NPC with
   * no informative evidence has no basis for a belief, and this module
   * says so rather than defaulting to some arbitrary hypothesis. */
  readonly inferred?: InferredMechanism;
}

function isBreedingObservation(detail: unknown): detail is BreedingObservation {
  if (typeof detail !== "object" || detail === null) return false;
  const d = detail as Record<string, unknown>;
  return (
    typeof d.sizeA === "number" &&
    typeof d.sizeB === "number" &&
    (d.coreA === "A" || d.coreA === "B") &&
    (d.coreB === "A" || d.coreB === "B") &&
    (d.offspringCore === "A" || d.offspringCore === "B")
  );
}

function witnessedCrosses(knot: Knot): BreedingObservation[] {
  const observations: BreedingObservation[] = [];
  for (const event of knot.events) {
    if (event.kind !== HEREDITY_CROSS_OBSERVED_EVENT_KIND) continue;
    if (isBreedingObservation(event.detail)) observations.push(event.detail);
  }
  return observations;
}

/**
 * The NPC's current belief about which inheritance mechanism is
 * operating, computed fresh from every cross recorded in its knot.
 * Pure: reads `npc.knot`, computes nothing about the world, mutates
 * nothing.
 */
export function currentHeredityBelief(npc: Npc): HeredityBelief {
  const observations = witnessedCrosses(npc.knot);
  const informativeCount = observations.filter((o) => o.coreA !== o.coreB).length;
  if (informativeCount === 0) {
    return { observationCount: observations.length, informativeCount: 0 };
  }
  return {
    observationCount: observations.length,
    informativeCount,
    inferred: inferInheritanceMechanism(observations),
  };
}

/**
 * Records one witnessed cross on `npc`'s own knot (always -- it's an
 * objective fact that it happened), then recomputes the NPC's belief.
 * If the belief's best-supported hypothesis changed identity as a
 * result, records a second, separate `heredity-belief-shift` event
 * with the from/to hypothesis names. Generic over `N extends Npc` so a
 * GroundedNpc (or any other Npc subtype) passed in comes back as the
 * same subtype, not widened to plain Npc -- this function only ever
 * touches `knot`, so every other field is carried through unchanged.
 */
export function recordHeredityObservation<N extends Npc>(npc: N, observation: BreedingObservation, at: number): N {
  const before = currentHeredityBelief(npc);
  const observedEvent: KnotEvent = {
    at,
    kind: HEREDITY_CROSS_OBSERVED_EVENT_KIND,
    participants: [npc.id],
    detail: observation,
  };
  const afterObservation: N = { ...npc, knot: recordEvent(npc.knot, observedEvent) };

  const after = currentHeredityBelief(afterObservation);
  const beforeName = before.inferred?.comparison.bestByBic;
  const afterName = after.inferred?.comparison.bestByBic;
  if (beforeName === afterName) return afterObservation;

  const detail: HeredityBeliefShiftDetail = { from: beforeName, to: afterName };
  const shiftEvent: KnotEvent = {
    at,
    kind: HEREDITY_BELIEF_SHIFT_EVENT_KIND,
    participants: [npc.id],
    detail,
  };
  return { ...afterObservation, knot: recordEvent(afterObservation.knot, shiftEvent) };
}
