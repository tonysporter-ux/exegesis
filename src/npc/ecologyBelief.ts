/**
 * Wiring ecologyInference.ts's reductionist-cognition proof case into
 * an actual Npc, mirroring heredityBelief.ts's own design: a witnessed
 * fact (here, one noisy population reading) is recorded as an
 * objective KnotEvent; the NPC's belief about the hidden carrying
 * capacity is a derived, on-demand projection of its own knot, never
 * cached; a second, separate KnotEvent records a real belief-shift
 * when the best-supported hypothesis's identity changes.
 *
 * One real difference from heredityBelief.ts, stated plainly rather
 * than papered over: geneticInference.ts's inference is cheap (closed-
 * form/O(1) per cross), so heredityBelief.ts recomputes belief on
 * every single witnessed observation and checks for a shift
 * automatically. ecologyInference.ts's inference is NOT cheap -- each
 * check re-runs a grid search of real ODE integrations (see
 * docs/ARCHITECTURE.md for the measured cost). Recomputing it on every
 * single population reading, the way heredityBelief.ts does for
 * breeding crosses, would make witnessing many readings prohibitively
 * slow for no real benefit (a shepherd doesn't re-derive their whole
 * theory of population dynamics after every single day's count
 * either). So here, recording an observation and checking for a
 * belief shift are deliberately SEPARATE operations: observations
 * accumulate cheaply via `recordEcologyObservation`, and the caller
 * decides when a shift-check is worth paying for via
 * `recordEcologyBeliefCheckpoint` -- once a season, not once a day, is
 * the natural cadence, and is for the caller (not this module) to
 * decide, since it depends on how often the npc actually reflects on
 * what it's seen.
 */

import type { Knot, KnotEvent, Npc } from "@core/types";
import { recordEvent } from "@knot/index";
import {
  inferCarryingCapacity,
  type InferCarryingCapacityOptions,
  type InferredCarryingCapacity,
  type PopulationObservation,
} from "./ecologyInference";

export const ECOLOGY_POPULATION_OBSERVED_EVENT_KIND = "ecology-population-observed";
export const ECOLOGY_BELIEF_SHIFT_EVENT_KIND = "ecology-belief-shift";

export interface EcologyBeliefShiftDetail {
  readonly from: string | undefined;
  readonly to: string | undefined;
}

export interface EcologyBelief {
  readonly observationCount: number;
  /** Absent only when there are no witnessed observations at all --
   * unlike heredityBelief.ts's "informative crosses" filter, a single
   * population reading is enough for inferCarryingCapacity to run (it
   * just won't have much to say), so there is no separate
   * "not-yet-informative" state here. */
  readonly inferred?: InferredCarryingCapacity;
}

function isPopulationObservation(detail: unknown): detail is PopulationObservation {
  if (typeof detail !== "object" || detail === null) return false;
  const d = detail as Record<string, unknown>;
  return (
    typeof d.time === "number" &&
    typeof d.logResource === "number" &&
    typeof d.logHerbivore === "number" &&
    typeof d.logPredator === "number"
  );
}

function witnessedPopulationObservations(knot: Knot): PopulationObservation[] {
  const observations: PopulationObservation[] = [];
  for (const event of knot.events) {
    if (event.kind !== ECOLOGY_POPULATION_OBSERVED_EVENT_KIND) continue;
    if (isPopulationObservation(event.detail)) observations.push(event.detail);
  }
  return observations;
}

/** Records one witnessed population reading on `npc`'s own knot.
 * Cheap and unconditional -- it happened, whether or not it changes
 * any belief. Does NOT recompute or check belief (see this module's
 * own header for why); call `currentEcologyBelief` or
 * `recordEcologyBeliefCheckpoint` separately when that's wanted. */
export function recordEcologyObservation<N extends Npc>(npc: N, observation: PopulationObservation, at: number): N {
  const event: KnotEvent = {
    at,
    kind: ECOLOGY_POPULATION_OBSERVED_EVENT_KIND,
    participants: [npc.id],
    detail: observation,
  };
  return { ...npc, knot: recordEvent(npc.knot, event) };
}

/**
 * The NPC's current belief, computed fresh from every population
 * reading recorded in its knot. Pure, but NOT cheap -- see this
 * module's header. Callers should call this only as often as they
 * actually need the answer, not on every observation.
 */
export function currentEcologyBelief(npc: Npc, options: InferCarryingCapacityOptions): EcologyBelief {
  const observations = witnessedPopulationObservations(npc.knot);
  if (observations.length === 0) return { observationCount: 0 };
  return { observationCount: observations.length, inferred: inferCarryingCapacity(observations, options) };
}

/**
 * Checks whether the NPC's belief has shifted since `previousBelief`
 * (typically the result of an earlier call to this function or to
 * `currentEcologyBelief`), and if so, records a real
 * `ecology-belief-shift` KnotEvent with the from/to hypothesis names --
 * the same before/after-compare-then-record pattern updateDisposition
 * and recordHeredityObservation already use, just performed as its own
 * explicit, caller-scheduled step instead of automatically on every
 * observation.
 */
export function recordEcologyBeliefCheckpoint<N extends Npc>(
  npc: N,
  previousBelief: EcologyBelief,
  options: InferCarryingCapacityOptions,
  at: number,
): { readonly npc: N; readonly belief: EcologyBelief } {
  const belief = currentEcologyBelief(npc, options);
  const beforeName = previousBelief.inferred?.comparison.bestByBic;
  const afterName = belief.inferred?.comparison.bestByBic;
  if (beforeName === afterName) return { npc, belief };

  const detail: EcologyBeliefShiftDetail = { from: beforeName, to: afterName };
  const event: KnotEvent = {
    at,
    kind: ECOLOGY_BELIEF_SHIFT_EVENT_KIND,
    participants: [npc.id],
    detail,
  };
  return { npc: { ...npc, knot: recordEvent(npc.knot, event) }, belief };
}
