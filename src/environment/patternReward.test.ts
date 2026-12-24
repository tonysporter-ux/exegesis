import { describe, expect, it } from "vitest";
import { generateColoredNoise } from "./coloredNoise";
import { measurePatternReward } from "./patternReward";

describe("measurePatternReward", () => {
  it("computes exact, hand-checkable accuracies on a controlled periodic fixture", () => {
    // signal alternates +1/-1 with period 2: signal[i] = +1 for even i, -1 for odd i.
    // With horizon=2, signal[t+2] always equals signal[t] -- so the reactive
    // (persistence) strategy is correct every single time: accuracy = 1.
    // With window=2, the trailing average of any two consecutive samples is
    // always 0 (one +1, one -1), so the sophisticated strategy always
    // predicts +1 regardless of t -- correct only when t is even (half the
    // time, modulo the exact parity split of the sampled range).
    const length = 20;
    const signal = Array.from({ length }, (_, i) => (i % 2 === 0 ? 1 : -1));
    const result = measurePatternReward(signal, { horizon: 2, window: 2 });

    expect(result.reactiveAccuracy).toBe(1);
    // start = window-1 = 1, end = length-horizon = 18 (exclusive) -> t in [1,17],
    // 8 even values (2,4,...,16) out of 17 total.
    expect(result.sampleCount).toBe(17);
    expect(result.sophisticatedAccuracy).toBeCloseTo(8 / 17, 10);
    expect(result.differential).toBeCloseTo(8 / 17 - 1, 10);
  });

  it("throws when the signal is too short for the window/horizon combination", () => {
    expect(() => measurePatternReward([1, 2, 3], { window: 4, horizon: 4 })).toThrow(/too short/);
  });

  // The central empirical claim this module exists to check (see
  // docs/ARCHITECTURE.md for the full 60-seed sweep this is a fast,
  // reduced-seed-count regression check of): the sophistication
  // advantage is statistically indistinguishable from zero in pure
  // noise, genuinely positive in an intermediate band, and genuinely
  // negative once the signal is smooth enough that reactive persistence
  // already dominates. Averaged over a modest seed count here for test
  // speed -- not asserting exact magnitudes, only the qualitative shape
  // that was actually measured, with margins well clear of the
  // seed-to-seed noise observed in the full sweep (stderr ~0.002-0.005
  // at these settings).
  it("shows near-zero advantage at beta=0, positive in an intermediate band, negative at high beta", () => {
    const horizon = 10;
    const window = 16;
    const seeds = Array.from({ length: 20 }, (_, i) => 5000 + i);

    const avgDifferential = (beta: number) => {
      const diffs = seeds.map((seed) => {
        const signal = generateColoredNoise(seed, 2048, beta);
        return measurePatternReward(signal, { horizon, window }).differential;
      });
      return diffs.reduce((sum, v) => sum + v, 0) / diffs.length;
    };

    const atZero = avgDifferential(0);
    const atPeakBand = avgDifferential(0.75);
    const atHigh = avgDifferential(2.5);

    expect(Math.abs(atZero)).toBeLessThan(0.02);
    expect(atPeakBand).toBeGreaterThan(0.005);
    expect(atHigh).toBeLessThan(-0.005);
  });
});
