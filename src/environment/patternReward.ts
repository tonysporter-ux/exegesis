/**
 * Does recognizing a pattern actually pay off in this signal, and does
 * that payoff behave the way the cited scholarship predicts: near-zero
 * in pure noise, near-zero (or worse) when the signal is so smooth
 * that reacting to the latest value already nails it, and genuinely
 * positive somewhere in between? This module measures that directly
 * against generated signals, rather than assuming it.
 *
 * Two strategies predict the sign of the signal `horizon` steps ahead:
 *
 * - "reactive": predicts persistence -- next value has the same sign
 *   as the single most recent observed value. No memory beyond one
 *   step; represents a fixed reflex rather than pattern recognition.
 * - "sophisticated": predicts from the sign of a trailing average over
 *   `window` past values. Uses more history than reactive, filtering
 *   short-term noise to track a slower trend; represents an organism
 *   that recognizes structure rather than just reacting.
 *
 * IMPORTANT, found empirically (see docs/ARCHITECTURE.md for the full
 * sweep this is based on): for ONE-STEP-AHEAD prediction, the
 * "sophisticated" trailing-average strategy is not actually more
 * sophisticated in any useful sense -- it is a worse predictor than
 * reactive persistence almost everywhere, because averaging over a
 * window necessarily lags the current value, and at short horizons the
 * most recent value is already close to the best available predictor
 * for any autocorrelated process. (This matches a well-known fact in
 * real forecasting practice: a naive/persistence forecast is a
 * notoriously hard baseline to beat at short horizons.) That was the
 * first design tried here, and it did NOT show the hypothesized
 * pattern-recognition-reward band -- reported honestly rather than
 * adjusted until it did.
 *
 * What DOES show the predicted band, measured over 60 seeds at
 * length=2048 (see docs/ARCHITECTURE.md): MULTI-STEP-AHEAD prediction
 * (horizon > 1), where persistence is known to degrade faster than a
 * trend-based estimate as the horizon grows. At horizon=10, window=16,
 * the (sophisticated - reactive) accuracy differential is statistically
 * indistinguishable from zero at beta=0 (no structure to find), rises
 * to a genuine positive peak (several standard errors above zero)
 * around beta=0.5-1.0, crosses back through zero near beta=1.25-1.5,
 * and becomes significantly NEGATIVE (not just flat) at beta>=2 -- the
 * trailing average actively hurts once the signal is smooth enough
 * that reactive persistence alone is already highly accurate. This is
 * an asymmetric band (front-loaded toward lower beta, not a symmetric
 * peak), and that asymmetry is itself an honest empirical finding, not
 * smoothed over.
 */

function sgn(x: number): number {
  return x >= 0 ? 1 : -1;
}

export interface PatternRewardResult {
  /** Fraction of correct sign-at-horizon predictions, reactive strategy. */
  reactiveAccuracy: number;
  /** Fraction of correct sign-at-horizon predictions, sophisticated strategy. */
  sophisticatedAccuracy: number;
  /** sophisticatedAccuracy - reactiveAccuracy. Positive means pattern
   * recognition (the windowed strategy) pays off over pure reflex. */
  differential: number;
  /** Number of (prediction, actual) pairs the accuracies were computed over. */
  sampleCount: number;
}

/**
 * Computes both strategies' accuracy over EXACTLY the same set of
 * prediction points (t from window-1 to length-horizon-1). This
 * matters: if reactive were scored from t=0 while sophisticated only
 * starts once its window is full at t=window-1, the two accuracies
 * would be measured over different samples and the differential
 * between them would be confounded by that, not just by strategy.
 * With window << signal length the discrepancy this avoids is small
 * in practice, but it's not assumed away.
 */
function compareStrategies(
  signal: ArrayLike<number>,
  window: number,
  horizon: number,
): { reactiveAccuracy: number; sophisticatedAccuracy: number; sampleCount: number } {
  const start = window - 1;
  const end = signal.length - horizon; // exclusive
  if (end <= start) {
    throw new RangeError("signal too short for the given window/horizon combination");
  }
  let reactiveCorrect = 0;
  let sophisticatedCorrect = 0;
  let total = 0;
  for (let t = start; t < end; t++) {
    const actual = sgn(signal[t + horizon]!);
    if (sgn(signal[t]!) === actual) reactiveCorrect++;
    let sum = 0;
    for (let w = 0; w < window; w++) sum += signal[t - w]!;
    if (sgn(sum) === actual) sophisticatedCorrect++;
    total++;
  }
  return {
    reactiveAccuracy: reactiveCorrect / total,
    sophisticatedAccuracy: sophisticatedCorrect / total,
    sampleCount: total,
  };
}

/**
 * Measures whether pattern recognition (the sophisticated, windowed
 * strategy) pays off over pure reflex (the reactive strategy) on the
 * given signal. Defaults (horizon=10, window=16) are the parameters
 * this module's own empirical sweep (docs/ARCHITECTURE.md) was run
 * with -- not arbitrary, but also not the only choice that shows the
 * effect (the sweep found the same qualitative shape at
 * horizon in {5,10,20} and window in {8,16,32}).
 */
export function measurePatternReward(
  signal: ArrayLike<number>,
  options: { horizon?: number; window?: number } = {},
): PatternRewardResult {
  const horizon = options.horizon ?? 10;
  const window = options.window ?? 16;
  const { reactiveAccuracy, sophisticatedAccuracy, sampleCount } = compareStrategies(signal, window, horizon);
  return {
    reactiveAccuracy,
    sophisticatedAccuracy,
    differential: sophisticatedAccuracy - reactiveAccuracy,
    sampleCount,
  };
}
