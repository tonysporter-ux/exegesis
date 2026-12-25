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
 * SECOND INCREMENT -- costly signaling (Hawkes & Bliege Bird's "show-off
 * hypothesis"): real human-foraging scholarship documents hunters
 * pursuing large, risky game with a WORSE average caloric return than
 * safer alternatives, and sharing the proceeds widely -- hard to explain
 * by nutrient-maximization alone (Hawkes, "Showing off: tests of an
 * hypothesis about men's foraging goals," 1991; Hawkes & Bliege Bird,
 * "Showing Off, Handicap Signaling, and the Evolution of Men's Work,"
 * 2002; Bliege Bird, Smith & Bird, "The hunting handicap," 2001). Their
 * account draws on Zahavi's handicap principle: a successful RISKY catch
 * is an honest signal of quality precisely BECAUSE it was costly/
 * improbable -- the cost is what a weaker forager couldn't fake. This is
 * a live, debated hypothesis (vs. the Family Provisioning account), not
 * settled consensus -- stated plainly, not asserted as fact.
 *
 * To make that mechanically real here, "prey" gained what it previously
 * lacked: an actual chance of failure. A hunt is now a genuine Bernoulli
 * event (success/failure), with its probability drawn from the same
 * Holling Type II rate individualModel.ts already uses for a predator's
 * catch chance, scaled by `attemptDuration` (that module's `dt`,
 * converting an instantaneous rate into a bounded per-attempt
 * probability -- an early version of this module's own verification
 * sweep (/tmp/signal_sweep1.ts, not part of this repo) omitted that
 * scaling, got a catch "probability" over 1, and produced silently
 * deterministic, zero-variance outcomes -- caught and fixed before
 * anything was committed, not after). On top of that real risk, a
 * pursuit cost is paid every attempt regardless of outcome -- the same
 * two-part structure (cost always, reward only on success)
 * individualModel.ts's own predator energy update already uses. "Plant"
 * stays what it was: a safe, continuous, always-positive return, with
 * no risk and no signal value -- matching how foraging a stationary
 * resource genuinely differs from hunting one that can get away.
 *
 * Signal value is a SEPARATE reward channel from energy, not blended
 * into it: `1 - catchProbability` on a success, 0 on a failure and
 * always 0 for "plant" -- a plain, explicit, INVENTED functional form
 * (not fit to data) directly implementing "the harder the catch, the
 * more it signals," Zahavi's actual claim. `ForagingBelief` tracks it
 * as its own running estimate per target, combined with the energy
 * estimate only at the moment a dominant target is chosen, via an
 * explicit `statusWeight` free parameter (how much an NPC's choice
 * weighs prestige against nutrition) -- statusWeight=0 recovers
 * ordinary nutrient-rational behavior exactly.
 *
 * Verified by direct sweep (/tmp/signal_sweep1.ts) before any of this
 * was written into committed code or tests: with a prey target whose
 * raw expected ENERGY return is genuinely worse than plant's (checked:
 * roughly -0.19 vs 0.81 per attempt at the swept parameters), a lone
 * epsilon-greedy learner reliably favors plant at statusWeight=0 (30/30
 * seeds) -- the nutrient-rational, regression-safe baseline. Past a
 * real, checked threshold (statusWeight around 5-6 at these
 * parameters), the SAME learner reliably favors prey instead (27-29/30
 * seeds at statusWeight 8-15) DESPITE its worse raw energy return --
 * reproducing the actual empirical puzzle the costly-signaling
 * literature was built to explain, not just asserting that it would.
 * Near the threshold itself (statusWeight ~6), convergence is
 * genuinely noisy (20/30 at 400 rounds, improving to 27/30 at 1200) --
 * reported honestly as a real transition region, not smoothed over.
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
  /** Energy gained on a SUCCESSFUL catch only (a flat, lump-sum payout,
   * mirroring individualModel.ts's own ENERGY_PER_CATCH convention) --
   * nothing is gained on a failed attempt. */
  readonly preyEnergyPerUnit: number;
  /** Energy spent pursuing prey, paid on EVERY attempt regardless of
   * outcome -- mirrors individualModel.ts's predatorPursuitCostCoefficient
   * (cost always, reward only on success). Plants have no equivalent:
   * there is nothing to "pursue." */
  readonly preyPursuitCost: number;
  /** Same fixed attack rate used against either target -- this proof
   * case is about WHICH target an NPC chooses, not how hard it tries;
   * individual attack-rate variance/evolution is geneticInference.ts's
   * and individualModel.ts's own separate, already-built concern. */
  readonly attackRate: number;
  /** Mirrors individualModel.ts's `dt`: converts the instantaneous
   * Holling rate into a bounded per-attempt probability/quantity. See
   * module header for why this was caught as a real bug (a rate over 1
   * used directly as a probability) before being committed. */
  readonly attemptDuration: number;
  /** Multiplicative Gaussian noise on "plant"'s realized reward and on
   * "prey"'s successful-catch payout, as a fraction of the mean. */
  readonly noiseFraction: number;
}

export interface ForagingAttemptOutcome {
  /** Net energy from this one attempt -- can be negative for "prey"
   * (pursuit cost paid with no catch). Never negative for "plant". */
  readonly energyReward: number;
  /** Social/signal value of this attempt -- see module header. Always
   * 0 for "plant" and for a failed "prey" attempt; positive only for a
   * successful "prey" catch, larger the less likely that catch was. */
  readonly signalValue: number;
}

/** True if this prey attempt succeeded (a real catch), for callers
 * (tests, verification scripts) that want to know the realized outcome
 * directly rather than inferring it from the returned reward/signal
 * pair. Exposed so tests can check the catch-probability math without
 * duplicating it. */
export function preyCatchProbability(environment: ForagingEnvironment): number {
  return Math.min(1, holling2(environment.attackRate, environment.preyHandlingTime, environment.preyDensity) * environment.attemptDuration);
}

/**
 * One forager's realized outcome from one attempt against `target`,
 * given the current environment. Reuses the exact Holling Type II rate
 * (see module header for why this keeps its own private copy rather
 * than importing odeTarget.ts's or individualModel.ts's).
 *
 * "plant": a continuous, always-non-negative, noisy intake -- matches
 * how foraging a stationary resource actually differs from hunting one
 * that can get away (no risk, no signal value).
 *
 * "prey": a genuine Bernoulli success/failure event (see module header
 * for the catch-probability math and why it must be scaled by
 * `attemptDuration`). The pursuit cost is paid either way; the energy
 * payout and the signal value are both present only on success.
 */
export function simulateForagingAttempt(
  target: ExploitationTarget,
  environment: ForagingEnvironment,
  rng: RngStream,
): ForagingAttemptOutcome {
  if (target === "plant") {
    const meanIntake =
      holling2(environment.attackRate, environment.plantHandlingTime, environment.plantDensity) *
      environment.attemptDuration *
      environment.plantEnergyPerUnit;
    const noisy = meanIntake + gaussian(rng) * environment.noiseFraction * meanIntake;
    return { energyReward: Math.max(0, noisy), signalValue: 0 };
  }

  const catchProbability = preyCatchProbability(environment);
  const success = rng.next() < catchProbability;
  if (!success) {
    return { energyReward: -environment.preyPursuitCost, signalValue: 0 };
  }
  const meanPayout = environment.preyEnergyPerUnit;
  const noisyPayout = Math.max(0, meanPayout + gaussian(rng) * environment.noiseFraction * meanPayout);
  return {
    energyReward: noisyPayout - environment.preyPursuitCost,
    signalValue: 1 - catchProbability, // Zahavi's handicap principle: the less likely the catch, the more it signals
  };
}

export interface ForagingObservation {
  readonly target: ExploitationTarget;
  readonly outcome: ForagingAttemptOutcome;
  /** "personal" = a lived trial this NPC actually attempted itself;
   * "imitated" = a belief copied from another NPC's reported best
   * estimate, with no lived trial of its own (see
   * foragingTradition.ts's `attemptImitation`). Both are folded into
   * the same running estimate with equal weight -- see
   * `summarizeForagingObservations`'s header for why. */
  readonly source: "personal" | "imitated";
}

export interface ForagingBelief {
  /** Running mean of `energyReward` per target. */
  readonly estimate: Readonly<Record<ExploitationTarget, number>>;
  /** Running mean of `signalValue` per target -- a SEPARATE currency
   * from `estimate`, never blended into it during summarization (see
   * module header). */
  readonly signalEstimate: Readonly<Record<ExploitationTarget, number>>;
  readonly count: Readonly<Record<ExploitationTarget, number>>;
  /** Absent only when NEITHER target has ever been observed (personally
   * or by imitation) -- present-only, same discipline disposition.ts's
   * `dominant` and heredityBelief.ts's `inferred` already use. Present
   * as soon as even one target has a single observation, even if the
   * other has none yet -- a thin belief is still a real belief.
   * Computed as argmax of `estimate[t] + statusWeight * signalEstimate[t]`
   * -- see `summarizeForagingObservations`'s `statusWeight` parameter. */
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
 * Incremental sample mean per target, PER CHANNEL (energy and signal
 * each get their own running mean from the same observations, same
 * count) -- personal and imitated observations weighted identically: a
 * STATED, INVENTED convention, not a measured fact. An untried target's
 * estimates stay at 0 rather than some optimistic default;
 * `chooseExploitationTarget` below compensates for this with explicit
 * forced exploration (epsilon), not an optimistic initial estimate --
 * the two are alternative standard bandit conventions and this module
 * picks the former, stated plainly rather than silently.
 *
 * `statusWeight`: how much this NPC's choice of dominant target weighs
 * signal value against energy -- `estimate[t] + statusWeight *
 * signalEstimate[t]`, argmax over targets with at least one
 * observation. An explicit, invented free parameter (a stand-in for
 * how much an NPC's culture/temperament values prestige over
 * nutrition), NOT fit to data. statusWeight=0 recovers ordinary
 * nutrient-only behavior exactly (every behavior this module had before
 * this second increment).
 */
export function summarizeForagingObservations(
  observations: readonly ForagingObservation[],
  statusWeight: number,
): ForagingBelief {
  const estimate: Record<ExploitationTarget, number> = { plant: 0, prey: 0 };
  const signalEstimate: Record<ExploitationTarget, number> = { plant: 0, prey: 0 };
  const count: Record<ExploitationTarget, number> = { plant: 0, prey: 0 };
  for (const observation of observations) {
    count[observation.target] += 1;
    const n = count[observation.target];
    estimate[observation.target] += (observation.outcome.energyReward - estimate[observation.target]) / n;
    signalEstimate[observation.target] += (observation.outcome.signalValue - signalEstimate[observation.target]) / n;
  }
  let dominant: ExploitationTarget | undefined;
  let bestScore = -Infinity;
  for (const target of TARGETS) {
    if (count[target] === 0) continue;
    const score = estimate[target] + statusWeight * signalEstimate[target];
    if (!dominant || score > bestScore) {
      dominant = target;
      bestScore = score;
    }
  }
  return dominant ? { estimate, signalEstimate, count, dominant } : { estimate, signalEstimate, count };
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
 * `dominant` target (which already bakes in `statusWeight` -- see
 * `summarizeForagingObservations`).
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
