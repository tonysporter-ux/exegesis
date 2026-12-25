import { describe, expect, it } from "vitest";
import { generateColoredNoise } from "./coloredNoise";

function lag1Autocorrelation(signal: Float64Array): number {
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < signal.length - 1; i++) numerator += signal[i]! * signal[i + 1]!;
  for (let i = 0; i < signal.length; i++) denominator += signal[i]! * signal[i]!;
  return numerator / denominator;
}

describe("generateColoredNoise", () => {
  it("is deterministic for the same seed", () => {
    const a = generateColoredNoise(42, 256, 1);
    const b = generateColoredNoise(42, 256, 1);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it("produces genuinely different signals for different seeds", () => {
    const a = generateColoredNoise(1, 256, 1);
    const b = generateColoredNoise(2, 256, 1);
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it("normalizes to zero mean and unit variance regardless of beta", () => {
    for (const beta of [0, 1, 2, 3]) {
      const signal = generateColoredNoise(7, 512, beta);
      const mean = signal.reduce((sum, v) => sum + v, 0) / signal.length;
      const variance = signal.reduce((sum, v) => sum + (v - mean) ** 2, 0) / signal.length;
      expect(mean).toBeCloseTo(0, 9);
      expect(variance).toBeCloseTo(1, 6);
    }
  });

  it("rejects a length that is not a power of 2", () => {
    expect(() => generateColoredNoise(1, 100, 1)).toThrow(/power of 2/);
  });

  it("rejects a negative beta", () => {
    expect(() => generateColoredNoise(1, 256, -0.1)).toThrow(/non-negative/);
  });

  // The actual claim this generator exists to satisfy: beta genuinely
  // tunes how autocorrelated (structured/predictable) the signal is,
  // monotonically, from ~0 (white noise, beta=0) toward ~1 (highly
  // autocorrelated, high beta). Measured directly, not assumed from
  // the construction -- confirms the spectral-synthesis implementation
  // actually behaves the way its design intends.
  it("produces lag-1 autocorrelation that increases monotonically with beta", () => {
    const betas = [0, 0.5, 1, 1.5, 2, 2.5, 3];
    const avgAutocorrelations = betas.map((beta) => {
      const seeds = [11, 22, 33, 44, 55];
      const values = seeds.map((seed) => lag1Autocorrelation(generateColoredNoise(seed, 1024, beta)));
      return values.reduce((sum, v) => sum + v, 0) / values.length;
    });
    for (let i = 1; i < avgAutocorrelations.length; i++) {
      expect(avgAutocorrelations[i]).toBeGreaterThan(avgAutocorrelations[i - 1]!);
    }
    // beta=0 should be close to uncorrelated, beta=3 close to fully autocorrelated.
    expect(Math.abs(avgAutocorrelations[0]!)).toBeLessThan(0.05);
    expect(avgAutocorrelations[avgAutocorrelations.length - 1]!).toBeGreaterThan(0.99);
  });
});
