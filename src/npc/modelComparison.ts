/**
 * Model comparison: choosing among a small, hand-specified set of
 * candidate explanations for observed data, by how well each explains
 * the data once a penalty for extra free parameters is subtracted.
 *
 * This is the honestly-scoped, tractable version of what this
 * project's design discussion called Bayesian program induction
 * (Tenenbaum, Goodman, Ullman) -- real open-ended program induction
 * searches an UNBOUNDED space of candidate explanations; this searches
 * a small, FIXED set someone (today, this module's one caller) already
 * wrote down. That's a genuine difference in scope, not a renamed
 * version of the same thing, and it's stated here so nothing downstream
 * mistakes this for more than it is. What it still buys, honestly: a
 * real test of whether a hidden generating process can be distinguished
 * from indirect behavioral evidence alone, including recovering a
 * hidden PARAMETER of that process (see geneticInference.ts), not just
 * picking a label.
 *
 * The actual selection criterion is BIC (Schwarz 1978): bic = -2*logLik
 * + numParameters*ln(n). It's the standard, well-established way to
 * compare models with different numbers of free parameters without
 * just picking whichever fits the training data best: a model with
 * more free parameters can always fit at least as well as a simpler
 * one, purely by having more freedom to tune, even when it isn't a
 * better explanation of the underlying process -- BIC's penalty term
 * exists specifically to stop that from winning by default.
 */

export interface Hypothesis<Observation> {
  readonly name: string;
  /** Free parameters this hypothesis fits to the data -- used only for
   * the BIC complexity penalty. 0 for a hypothesis with no tunable
   * parameters at all (a fixed, fully specified functional form). */
  readonly numParameters: number;
  /** Total log-likelihood of `observations` under this hypothesis at
   * its best-fit parameters. Any fitting (e.g. a maximum-likelihood
   * search over a free parameter) happens inside this function --
   * different hypotheses may need entirely different fitting
   * procedures, so this module does not prescribe one. */
  readonly logLikelihood: (observations: readonly Observation[]) => number;
}

export interface HypothesisScore {
  readonly name: string;
  readonly logLikelihood: number;
  readonly bic: number;
}

export interface ModelComparisonResult {
  /** Same order as the `hypotheses` array passed in. */
  readonly scores: readonly HypothesisScore[];
  /** The name of whichever hypothesis has the lowest (best) BIC. */
  readonly bestByBic: string;
}

export function compareHypotheses<Observation>(
  observations: readonly Observation[],
  hypotheses: readonly Hypothesis<Observation>[],
): ModelComparisonResult {
  if (observations.length === 0) {
    throw new Error("compareHypotheses: need at least one observation.");
  }
  if (hypotheses.length === 0) {
    throw new Error("compareHypotheses: need at least one hypothesis to compare.");
  }
  const n = observations.length;
  const scores: HypothesisScore[] = hypotheses.map((hypothesis) => {
    const logLikelihood = hypothesis.logLikelihood(observations);
    if (!Number.isFinite(logLikelihood)) {
      throw new Error(
        `compareHypotheses: hypothesis "${hypothesis.name}" returned a non-finite log-likelihood. ` +
          "The usual cause is a prediction of exactly probability 0 or 1 that the data then " +
          "contradicts -- clamp predicted probabilities away from the 0/1 boundary (see " +
          "bernoulliLogLikelihood's own clamping for the convention this module expects).",
      );
    }
    const bic = -2 * logLikelihood + hypothesis.numParameters * Math.log(n);
    return { name: hypothesis.name, logLikelihood, bic };
  });
  const bestByBic = scores.reduce((best, score) => (score.bic < best.bic ? score : best)).name;
  return { scores, bestByBic };
}

/**
 * Log-likelihood of a sequence of binary outcomes under per-observation
 * predicted probabilities -- the standard Bernoulli log-likelihood.
 * Predicted probabilities are clamped away from the exact 0/1 boundary:
 * a hypothesis that predicts certainty and is then contradicted by even
 * one observation would otherwise have log-likelihood exactly
 * -Infinity, which doesn't make it "very unlikely" relative to other
 * hypotheses, it makes it impossible to even compare -- not what a
 * reasonable continuous relaxation of "always/never" should do when one
 * exception has been observed out of many trials.
 */
export function bernoulliLogLikelihood(
  outcomes: readonly boolean[],
  predictedProbabilityOfTrue: readonly number[],
): number {
  if (outcomes.length !== predictedProbabilityOfTrue.length) {
    throw new Error("bernoulliLogLikelihood: outcomes and predictedProbabilityOfTrue must be the same length.");
  }
  const EPSILON = 1e-9;
  let total = 0;
  for (let i = 0; i < outcomes.length; i++) {
    const p = Math.min(1 - EPSILON, Math.max(EPSILON, predictedProbabilityOfTrue[i]!));
    total += outcomes[i]! ? Math.log(p) : Math.log(1 - p);
  }
  return total;
}

/**
 * Log-likelihood of a sequence of continuous, real-valued observations
 * under per-observation predicted means and a single shared noise
 * standard deviation `sigma` -- the standard i.i.d. Gaussian
 * log-likelihood used throughout time-series model fitting (e.g.
 * comparing candidate ODE models against noisy observed trajectories).
 * `sigma` is a genuine free parameter of the OBSERVATION process (how
 * noisy the measurement is), not of the hypothesis being scored -- so,
 * same convention as bernoulliLogLikelihood, this function does not
 * itself contribute to a Hypothesis's `numParameters`; whether a
 * particular use of this function treats sigma as known/fixed or
 * fits it (and if so, counts it in numParameters) is a decision for
 * the caller, stated plainly in that caller's own comments.
 *
 * This is the second likelihood family this module provides (the first
 * being bernoulliLogLikelihood for binary outcomes), added specifically
 * to test whether compareHypotheses/BIC, built and proven on discrete
 * genetics outcomes, actually generalizes to a structurally different
 * kind of evidence -- continuous, noisy, time-ordered measurements --
 * rather than being accidentally genetics-shaped. See ecologyInference.ts
 * for the proof case this enabled.
 */
export function gaussianLogLikelihood(
  observed: readonly number[],
  predictedMean: readonly number[],
  sigma: number,
): number {
  if (observed.length !== predictedMean.length) {
    throw new Error("gaussianLogLikelihood: observed and predictedMean must be the same length.");
  }
  if (!(sigma > 0)) {
    throw new Error("gaussianLogLikelihood: sigma must be a positive number.");
  }
  const variance = sigma * sigma;
  const normalizingConstant = -0.5 * Math.log(2 * Math.PI * variance);
  let total = 0;
  for (let i = 0; i < observed.length; i++) {
    const residual = observed[i]! - predictedMean[i]!;
    total += normalizingConstant - (residual * residual) / (2 * variance);
  }
  return total;
}
