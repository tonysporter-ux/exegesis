/**
 * Foraging strategy — a standalone, non-language "tradition" proof
 * case: can an NPC-level population develop different, persistent
 * exploitation habits for the same resource purely through individual
 * trial-and-error plus imitation, with no symbolic communication at
 * all? This is deliberately NOT the same kind of proof case as
 * geneticInference.ts/ecologyInference.ts (which each recover one
 * fixed, objectively-true hidden parameter from data). There is no
 * single hidden truth here to recover -- this module is about DECISION
 * and ACTION, the first place this project has built a belief -> choice
 * function rather than only an observation -> belief one.
 *
 * Grounding for the two exploitation targets ("plant" vs "prey") and
 * why trial-and-error starts with easier targets: this directly mirrors
 * the resource/herbivore difficulty ladder already real and tested in
 * this lab (odeTarget.ts / individualModel.ts) -- a plant-like resource
 * is passive (no counter-response), prey is a population that can be
 * harder to extract energy from depending on handling time and density.
 * `simulateForagingAttempt` below reuses the exact Holling Type II
 * functional response both of those modules already use -- each of
 * THOSE modules already keeps its own private copy rather than cross-
 * importing a single one-line formula (odeTarget.ts computes
 * population-level dynamics, individualModel.ts computes individual
 * stochastic population outcomes); this is a third, genuinely different
 * use (a single forager's own per-attempt yield), so it keeps its own
 * copy too, following that same already-established convention rather
 * than inventing a shared import for one expression.
 *
 * Why social learning needs to be tested against EQUAL-value targets,
 * not just one objectively-better target: a direct empirical sweep
 * (/tmp/trad_sweep1.ts, /tmp/trad_sweep2.ts, not part of this repo)
 * checked this before any of this module was written, and found:
 *  - With one target genuinely better (even by only ~5%), a lone
 *    epsilon-greedy learner reliably finds it within a few hundred
 *    trials -- individual learning alone already solves that case, so
 *    imitation adds speed but no NEW explanatory power there.
 *  - With the two targets truly EQUAL in expected value, independent
 *    non-interacting groups of learners (no imitation) stay close to an
 *    even, noisy split -- no consensus forms on its own.
 *  - The SAME equal-value groups, given imitation, reliably lock onto
 *    ONE target each -- and, critically, DIFFERENT groups lock onto
 *    DIFFERENT targets (checked across 8 independent group seeds).
 *    This is the real, checked signature of a "tradition" in the sense
 *    Whiten et al.'s chimpanzee-culture work and the classic Japanese-
 *    macaque potato-washing case use the term: a socially-maintained,
 *    path-dependent habit with no individually-discoverable "right
 *    answer" behind it, distinct from ordinary adaptive learning.
 *  - With a real (non-trivial, ~10%) true gap between targets, strong
 *    imitation did NOT lock any of 30 independently-reseeded groups
 *    onto the objectively worse option at this noise level -- i.e.
 *    social copying here does not easily override individually
 *    available evidence. This is a real, specific, checked finding at
 *    these parameters, not a general claim that imitation can never
 *    produce a maladaptive lock-in (Henrich & Boyd 1998 document real
 *    cases where it can) -- that failure mode was looked for and not
 *    found here, and is left as an open question rather than asserted
 *    either way.
 *
 * This module (foragingStrategy.ts) is the standalone, Npc-independent
 * half: the policy (epsilon-greedy target choice, a standard, explicit,
 * INVENTED bandit convention, not an empirical claim) and the reward
 * model. foragingTradition.ts wires it into an actual Npc via Knot,
 * mirroring heredityBelief.ts/ecologyBelief.ts's own split between a
 * standalone proof-case module and its Npc-wiring module.
 */

import { gaussian, type RngStream } from "@core/rng";

export type ExploitationTarget = "plant" | "prey";

function holling2(attackRate: number, handlingTime: number, density: number): number {
  return (attackRate * density) / (1 + attackRate * handlingTime * density);
}

export interface ForagingEnvironment {
  readonly plantDensity: number;
  readonly preyDensity: number;
  readonly plantHandlingTime: number;
  readonly preyHandlingTime: number;
  readonly plantEnergyPerUnit: number;
  readonly preyEnergyPerUnit: number;
  /** Same fixed attack rate used against either target -- this proof
   * case is about WHICH target an NPC chooses, not how hard it tries;
   * individual attack-rate variance/evolution is geneticInference.ts's
   * and individualModel.ts's own separate, already-built concern. */
  readonly attackRate: number;
  /** Multiplicative Gaussian noise on the realized reward, as a
   * fraction of the mean -- an attempt's outcome is noisy even when the
   * underlying environment is stationary. */
  readonly noiseFraction: number;
}

/**
 * One forager's realized energy yield from one attempt against
 * `target`, given the current environment. Reuses the exact Holling
 * Type II rate (see module header for why this keeps its own private
 * copy rather than importing odeTarget.ts's or individualModel.ts's).
 * Never negative -- a foraging attempt cannot yield negative energy,
 * only none.
 */
export function simulateForagingAttempt(
  target: ExploitationTarget,
  environment: ForagingEnvironment,
  rng: RngStream,
): number {
  const density = target === "plant" ? environment.plantDensity : environment.preyDensity;
  const handlingTime = target === "plant" ? environment.plantHandlingTime : environment.preyHandlingTime;
  const energyPerUnit = target === "plant" ? environment.plantEnergyPerUnit : environment.preyEnergyPerUnit;
  const meanIntake = holling2(environment.attackRate, handlingTime, density) * energyPerUnit;
  const noisy = meanIntake + gaussian(rng) * environment.noiseFraction * meanIntake;
  return Math.max(0, noisy);
}

export interface ForagingObservation {
  readonly target: ExploitationTarget;
  readonly reward: number;
  /** "personal" = a lived trial this NPC actually attempted itself;
   * "imitated" = a belief copied from another NPC's reported best
   * estimate, with no lived trial of its own (see
   * foragingTradition.ts's `attemptImitation`). Both are folded into
   * the same running estimate with equal weight -- see
   * `summarizeForagingObservations`'s header for why. */
  readonly source: "personal" | "imitated";
}

export interface ForagingBelief {
  readonly estimate: Readonly<Record<ExploitationTarget, number>>;
  readonly count: Readonly<Record<ExploitationTarget, number>>;
  /** Absent only when NEITHER target has ever been observed (personally
   * or by imitation) -- present-only, same discipline disposition.ts's
   * `dominant` and heredityBelief.ts's `inferred` already use. Present
   * as soon as even one target has a single observation, even if the
   * other has none yet -- a thin belief is still a real belief. */
  readonly dominant?: ExploitationTarget;
}

const TARGETS: readonly ExploitationTarget[] = ["plant", "prey"];

/**
 * Folds a list of foraging observations (personal and/or imitated, in
 * any order) into a current belief. A pure function over its input --
 * see foragingTradition.ts's `currentForagingBelief` for how this is
 * used as a projection of an Npc's own knot, exactly mirroring
 * heredityBelief.ts's `currentHeredityBelief` and ecologyBelief.ts's
 * `currentEcologyBelief`.
 *
 * Incremental sample mean per target, personal and imitated
 * observations weighted identically: a STATED, INVENTED convention,
 * not a measured fact -- an imitated belief is treated as exactly one
 * ordinary observation of that target's quality, no more authoritative
 * than one lived trial and no less. An untried target's estimate stays
 * at 0 rather than some optimistic default; `chooseExploitationTarget`
 * below compensates for this with explicit forced exploration
 * (epsilon), not an optimistic initial estimate -- the two are
 * alternative standard bandit conventions and this module picks the
 * former, stated plainly rather than silently.
 */
export function summarizeForagingObservations(observations: readonly ForagingObservation[]): ForagingBelief {
  const estimate: Record<ExploitationTarget, number> = { plant: 0, prey: 0 };
  const count: Record<ExploitationTarget, number> = { plant: 0, prey: 0 };
  for (const observation of observations) {
    count[observation.target] += 1;
    estimate[observation.target] += (observation.reward - estimate[observation.target]) / count[observation.target];
  }
  let dominant: ExploitationTarget | undefined;
  for (const target of TARGETS) {
    if (count[target] === 0) continue;
    if (!dominant || estimate[target] > estimate[dominant]) dominant = target;
  }
  return dominant ? { estimate, count, dominant } : { estimate, count };
}

export interface ChooseTargetOptions {
  /** Probability of exploring uniformly at random instead of acting on
   * the current best estimate. A standard, explicit, invented
   * exploration constant -- not fit or derived from anything. */
  readonly epsilon: number;
}

/**
 * Epsilon-greedy target choice: the first belief -> ACTION function in
 * this project (every prior belief module -- Disposition,
 * HeredityBelief, EcologyBelief -- stops at belief; nothing before this
 * reads a belief back out to decide what to do). With probability
 * `epsilon`, or if nothing has been observed for either target yet,
 * picks uniformly at random; otherwise acts on the belief's current
 * `dominant` target.
 */
export function chooseExploitationTarget(
  belief: ForagingBelief,
  options: ChooseTargetOptions,
  rng: RngStream,
): ExploitationTarget {
  if (belief.dominant === undefined || rng.next() < options.epsilon) {
    return rng.next() < 0.5 ? "plant" : "prey";
  }
  return belief.dominant;
}
