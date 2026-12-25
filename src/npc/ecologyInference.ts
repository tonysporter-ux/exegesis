/**
 * A second reductionist-cognition proof case, built specifically to
 * test whether modelComparison.ts's BIC engine -- built and proven on
 * discrete genetics outcomes (geneticInference.ts) -- actually
 * generalizes to a structurally different kind of evidence, or was
 * accidentally genetics-shaped. Genetics gave continuous+binary
 * (a size-weighted probability, a binary coreSystem outcome); this
 * gives continuous+continuous (noisy, time-ordered population counts),
 * exercising gaussianLogLikelihood instead of bernoulliLogLikelihood,
 * through the SAME compareHypotheses engine with no changes needed to
 * it -- real evidence the engine is domain-agnostic, not a renamed
 * second copy of the genetics case.
 *
 * The target phenomenon is the "paradox of enrichment" (Rosenzweig
 * 1971), already demonstrated directly in odeTarget.test.ts: raising
 * the resource's carrying capacity K destabilizes an otherwise-stable
 * predator-prey-producer equilibrium into growing oscillations. The
 * question here: can an inference process that is NEVER told the true
 * K, and sees only noisy, sparsely-sampled population counts over time
 * -- what a real observing NPC (a shepherd, a naturalist) could
 * plausibly witness, not a continuous perfect-precision readout --
 * recover (a) whether the hidden K requires anything beyond the
 * textbook stable baseline to explain what was observed, and (b) K
 * itself, when it does?
 *
 * Every simulated trajectory below comes from the REAL, already-tested
 * `integrateTriTrophic` (odeTarget.ts) -- never a reimplementation of
 * the ODE -- the same discipline geneticInference.ts followed for
 * produceOffspring. Observation noise is drawn from the shared,
 * already-tested `gaussian()` helper (core/rng.ts), not a second
 * Box-Muller implementation.
 *
 * Stated plainly, two invented-but-standard conventions this module
 * relies on:
 *
 *  - Population counts are observed on a LOG scale with additive
 *    Gaussian measurement error, not on the raw count scale. This is
 *    standard practice in population ecology (counts are usually
 *    treated as lognormally distributed, and it avoids a noisy
 *    observation ever predicting a nonsensical negative count), not
 *    an arbitrary choice invented for this module alone.
 *
 *  - The observation noise level `sigma` is treated as KNOWN to the
 *    observer, not itself something the inference has to recover --
 *    a real naturalist usually has an independent sense of how precise
 *    their own headcounts are (give or take X%), separate from the
 *    scientific question of which population dynamics are operating.
 *    Jointly inferring sigma too is a natural extension, not attempted
 *    here.
 */

import { gaussian, type RngStream } from "@core/rng";
import { integrateTriTrophic, type TriTrophicParams, type TriTrophicState } from "../ecology/odeTarget";
import { compareHypotheses, gaussianLogLikelihood, type Hypothesis, type ModelComparisonResult } from "./modelComparison";

/** The non-K parameters this proof case holds fixed and known, taken
 * directly from odeTarget.test.ts's own "paradox of enrichment"
 * check -- not invented fresh here. K alone is the hidden parameter. */
export const ECOLOGY_FIXED_PARAMS: Omit<TriTrophicParams, "K"> = {
  r: 1.0,
  a1: 0.05,
  h1: 0.5,
  e1: 0.5,
  m1: 0.1,
  a2: 0.05,
  h2: 0.5,
  e2: 0.5,
  m2: 0.1,
};

/** The known, textbook-stable baseline value of K this proof case
 * compares against: odeTarget.test.ts directly measured this K as
 * "effectively stable" (oscillation amplitude < 0.01) under these same
 * fixed parameters, so it is a real fact already established, not
 * assumed here. */
export const KNOWN_STABLE_K = 10;

/** Integration step size, matching odeTarget.test.ts's own convention. */
const DT = 0.01;

/** Populations are floored before taking a log, to avoid -Infinity if
 * a trajectory comes arbitrarily close to zero (clampNonNegative in
 * odeTarget.ts already prevents negative values, but not exact zero
 * near extinction). This floor is far below any biologically
 * meaningful population size in this proof case's parameter range. */
const LOG_FLOOR = 1e-6;

export interface PopulationObservation {
  readonly time: number;
  readonly logResource: number;
  readonly logHerbivore: number;
  readonly logPredator: number;
}

function logFloored(x: number): number {
  return Math.log(Math.max(LOG_FLOOR, x));
}

function initialStateFor(hiddenK: number): TriTrophicState {
  // R scaled to half the true carrying capacity, H/P at small nonzero
  // values -- the same convention odeTarget.test.ts's own enrichment
  // check already uses, not invented fresh for this module.
  return { R: hiddenK * 0.5, H: 5, P: 2 };
}

export interface GeneratePopulationObservationsOptions {
  readonly totalTimeUnits: number;
  readonly observeEveryTimeUnits: number;
  readonly sigma: number;
}

/**
 * Simulates the REAL tri-trophic ODE at a hidden true `carryingCapacity`
 * and samples noisy, log-scale observations of it at the given cadence
 * -- the data-generating side only, exactly mirroring
 * geneticInference.ts's `generateBreedingDataset`. The inference side
 * (`inferCarryingCapacity` below) is never told `carryingCapacity`.
 */
export function generatePopulationObservations(
  carryingCapacity: number,
  options: GeneratePopulationObservationsOptions,
  rng: RngStream,
): PopulationObservation[] {
  const steps = Math.round(options.totalTimeUnits / DT);
  const trajectory = integrateTriTrophic(
    { ...ECOLOGY_FIXED_PARAMS, K: carryingCapacity },
    initialStateFor(carryingCapacity),
    DT,
    steps,
  );
  const stride = Math.max(1, Math.round(options.observeEveryTimeUnits / DT));
  const observations: PopulationObservation[] = [];
  for (let i = 0; i < trajectory.length; i += stride) {
    const state = trajectory[i]!;
    observations.push({
      time: i * DT,
      logResource: logFloored(state.R) + options.sigma * gaussian(rng),
      logHerbivore: logFloored(state.H) + options.sigma * gaussian(rng),
      logPredator: logFloored(state.P) + options.sigma * gaussian(rng),
    });
  }
  return observations;
}

export interface InferCarryingCapacityOptions {
  readonly sigma: number;
  /** Grid search bounds/resolution for the freely-fit-K hypothesis.
   * Defaults (5..100 step 1) were chosen from a direct sweep (see
   * docs/ARCHITECTURE.md) as fine enough to recover K to within about
   * 1 unit without being so fine that routine use/tests become slow --
   * not a precision this module claims to guarantee for every case. */
  readonly gridMin?: number;
  readonly gridMax?: number;
  readonly gridStep?: number;
}

export interface InferredCarryingCapacity {
  readonly comparison: ModelComparisonResult;
  /** Present (nonzero) only when "freely-fit-K" is the best-supported
   * hypothesis -- 0 otherwise, the same present-only-when-relevant
   * convention geneticInference.ts's `recoveredMutationRate` already
   * uses, not a new one invented for this module. */
  readonly recoveredCarryingCapacity: number;
}

/**
 * Given only `observations` -- never the hidden true K that generated
 * them -- decides whether the textbook-stable K=10 baseline already
 * explains them, whether no real dynamics are needed at all (a flat
 * per-channel average), or whether a freely-fit K is needed, and if
 * so, what value best explains the data. The grid-search fit mirrors
 * geneticInference.ts's `fitMutationRate`: simple, deterministic,
 * transparent, not a more complex continuous optimizer this proof
 * case doesn't need.
 */
export function inferCarryingCapacity(
  observations: readonly PopulationObservation[],
  options: InferCarryingCapacityOptions,
): InferredCarryingCapacity {
  if (observations.length === 0) {
    throw new Error("inferCarryingCapacity: need at least one observation.");
  }
  const { sigma } = options;
  const gridMin = options.gridMin ?? 5;
  const gridMax = options.gridMax ?? 100;
  const gridStep = options.gridStep ?? 1;

  // The observer's own first reading is used as the simulated starting
  // state for every candidate hypothesis -- never the hidden true
  // initial condition, which would leak information the observer never
  // had.
  const first = observations[0]!;
  const initial: TriTrophicState = {
    R: Math.exp(first.logResource),
    H: Math.exp(first.logHerbivore),
    P: Math.exp(first.logPredator),
  };
  const lastTime = observations[observations.length - 1]!.time;
  const stepsNeeded = Math.round(lastTime / DT);

  const observed: number[] = [];
  for (const o of observations) observed.push(o.logResource);
  for (const o of observations) observed.push(o.logHerbivore);
  for (const o of observations) observed.push(o.logPredator);

  function predictedForK(K: number): number[] {
    const trajectory = integrateTriTrophic({ ...ECOLOGY_FIXED_PARAMS, K }, initial, DT, stepsNeeded);
    const predictedResource: number[] = [];
    const predictedHerbivore: number[] = [];
    const predictedPredator: number[] = [];
    for (const o of observations) {
      const index = Math.min(Math.round(o.time / DT), trajectory.length - 1);
      const state = trajectory[index]!;
      predictedResource.push(logFloored(state.R));
      predictedHerbivore.push(logFloored(state.H));
      predictedPredator.push(logFloored(state.P));
    }
    return [...predictedResource, ...predictedHerbivore, ...predictedPredator];
  }

  function logLikelihoodFor(predicted: readonly number[]): number {
    return gaussianLogLikelihood(observed, predicted, sigma);
  }

  let bestK = gridMin;
  let bestLogLikelihood = -Infinity;
  for (let K = gridMin; K <= gridMax; K += gridStep) {
    const logLikelihood = logLikelihoodFor(predictedForK(K));
    if (logLikelihood > bestLogLikelihood) {
      bestLogLikelihood = logLikelihood;
      bestK = K;
    }
  }

  const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const meanResource = mean(observations.map((o) => o.logResource));
  const meanHerbivore = mean(observations.map((o) => o.logHerbivore));
  const meanPredator = mean(observations.map((o) => o.logPredator));

  const hypotheses: readonly Hypothesis<PopulationObservation>[] = [
    {
      name: "null-no-dynamics",
      numParameters: 3, // one fitted constant per channel (closed-form sample mean)
      logLikelihood: () =>
        logLikelihoodFor([
          ...observations.map(() => meanResource),
          ...observations.map(() => meanHerbivore),
          ...observations.map(() => meanPredator),
        ]),
    },
    {
      name: "known-stable-baseline",
      numParameters: 0,
      logLikelihood: () => logLikelihoodFor(predictedForK(KNOWN_STABLE_K)),
    },
    {
      name: "freely-fit-K",
      numParameters: 1,
      logLikelihood: () => bestLogLikelihood,
    },
  ];

  const comparison = compareHypotheses(observations, hypotheses);
  const recoveredCarryingCapacity = comparison.bestByBic === "freely-fit-K" ? bestK : 0;
  return { comparison, recoveredCarryingCapacity };
}
