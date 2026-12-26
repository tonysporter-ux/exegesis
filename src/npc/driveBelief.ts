/**
 * Hunger-drive wiring — the first use, by any Npc decision in this
 * project, of the ported drive-web engine (`@ecology/driveWeb`, see
 * that file's own header for its provenance: a verbatim port from a
 * separate workspace's `drive-web-w1` branch, brought in as an inert,
 * unwired building block). This module is what wires it in.
 *
 * Scope, stated plainly: this is a SINGLE-axis use (`HUNGER` only).
 * The ported engine supports multiple coupled axes (its source
 * workspace uses it for 5-11 drives per species/phase), but this
 * project has no existing mechanics yet for the OTHER drives that
 * engine was built for in that workspace (no safety/predation risk,
 * no reproduction, no kin care) -- inventing those here, ungrounded in
 * anything this project has actually built, would be exactly the
 * "forced narrative" this project's standing discipline rules out.
 * `HUNGER` alone is grounded in something this project already
 * computes for real: `foragingStrategy.ts`'s per-attempt
 * `energyReward`. Extending to more axes is real future work, not
 * attempted here.
 *
 * `Npc` itself gains NO new state from this module -- `energyMarginOf`
 * is a pure, on-demand projection of `knot.events`, same discipline as
 * every other belief projection in this project (`currentForagingBelief`,
 * `computeDisposition`, etc: recomputed fresh from the knot on every
 * call, nothing cached, nothing added to the `Npc` shape).
 */

import type { Npc } from "@core/types";
import { clamp01, evaluateDriveWeb, type DriveAxisSpec, type DriveWebConfig } from "@ecology/driveWeb";
import { FORAGING_ATTEMPT_OBSERVED_EVENT_KIND } from "./foragingTradition";

export type HungerDriveId = "HUNGER";

export interface EnergyMarginOptions {
  /** Ticks over which a past foraging outcome's contribution to the
   * margin decays to half its original weight. An explicit, invented
   * recency window -- not fit to data. */
  readonly halfLifeTicks: number;
  /** Typical reward magnitude used to squash the decayed mean reward
   * into a [0, 1] margin (see `energyMarginOf`'s doc comment for the
   * exact mapping). An explicit, invented scale -- not fit to data. */
  readonly rewardScale: number;
}

function recordedEnergyReward(detail: unknown): number | undefined {
  if (typeof detail !== "object" || detail === null) return undefined;
  const outcome = (detail as Record<string, unknown>).outcome;
  if (typeof outcome !== "object" || outcome === null) return undefined;
  const reward = (outcome as Record<string, unknown>).energyReward;
  return typeof reward === "number" ? reward : undefined;
}

/**
 * A pure, on-demand [0, 1] "energy margin" projection of an Npc's own
 * knot: 0 is a sustained run of net losses, 1 a sustained run of
 * strong net gains, 0.5 is currently balanced OR never-yet-foraged (a
 * new Npc is not treated as already starving).
 *
 * Built only from events already recorded by `recordForagingAttempt` /
 * `attemptImitation` / `attemptConformistTransmission` (the
 * `foraging-attempt-observed` event kind) -- reuses facts this project
 * already computes rather than adding a new mechanic.
 *
 * The mapping is a STATED, INVENTED convention, not fit to any data:
 * each recorded attempt's `energyReward` is weighted by exponential
 * decay from its own `at` to `now` (half-life `halfLifeTicks`),
 * producing a recency-weighted mean reward; that mean is then squashed
 * into [0, 1] via `clamp01(0.5 + decayedMean / (2 * rewardScale))` -- a
 * break-even recent mean maps to the neutral margin 0.5, a mean reward
 * of `+rewardScale` or worse than `-rewardScale` saturates to 1 or 0
 * respectively.
 */
export function energyMarginOf(npc: Npc, now: number, options: EnergyMarginOptions): number {
  let weightedSum = 0;
  let weightTotal = 0;
  for (const event of npc.knot.events) {
    if (event.kind !== FORAGING_ATTEMPT_OBSERVED_EVENT_KIND) continue;
    const reward = recordedEnergyReward(event.detail);
    if (reward === undefined) continue;
    const age = Math.max(0, now - event.at);
    const weight = Math.pow(0.5, age / options.halfLifeTicks);
    weightedSum += weight * reward;
    weightTotal += weight;
  }
  if (weightTotal === 0) return 0.5;
  const decayedMean = weightedSum / weightTotal;
  return clamp01(0.5 + decayedMean / (2 * options.rewardScale));
}

export interface HungerDriveOptions {
  readonly energyMargin: EnergyMarginOptions;
  /** The single `HUNGER` axis's own drive-engine parameters (see
   * `@ecology/driveWeb`'s `DriveAxisSpec` for what each field means) --
   * an explicit, caller-stated parameter, not a hidden default, same
   * discipline `statusWeight`/`epsilon` already use elsewhere in this
   * project. */
  readonly axis: DriveAxisSpec<HungerDriveId>;
}

/**
 * This Npc's current hunger urgency: `energyMarginOf` run through the
 * ported drive-web engine's nonlinear acute-deficit curve (a single-
 * axis config -- no couplings exist yet, see this module's header).
 * 0 at full energy surplus, rising without bound as the margin
 * approaches 0 (a real, lived energy deficit).
 */
export function hungerDriveUrgency(npc: Npc, now: number, options: HungerDriveOptions): number {
  const margin = energyMarginOf(npc, now, options.energyMargin);
  const config: DriveWebConfig<HungerDriveId> = { axes: [options.axis], couplings: [] };
  const result = evaluateDriveWeb(config, { HUNGER: margin });
  return result.urgencies.HUNGER;
}

/**
 * Drive-urgency-modulated exploration rate: `baseEpsilon / (1 +
 * urgency)`. A stated, invented mapping, not fit to data: zero urgency
 * (full energy surplus) leaves `baseEpsilon` completely unchanged;
 * rising urgency (an acute, lived energy deficit) monotonically shrinks
 * it toward 0, biasing `chooseExploitationTarget` toward the current
 * belief's best-known target instead of blind random exploration -- an
 * Npc that is actually hungry has less appetite for risking a random,
 * possibly-worse choice than one already in comfortable surplus.
 */
export function driveModulatedEpsilon(baseEpsilon: number, urgency: number): number {
  return clamp01(baseEpsilon / (1 + Math.max(0, urgency)));
}
