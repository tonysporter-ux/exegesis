import { describe, expect, it } from "vitest";
import { fft, ifft } from "./fft";

describe("fft/ifft", () => {
  it("concentrates a pure sinusoid's energy at the correct bin (and its mirror)", () => {
    const n = 16;
    const freqBin = 3;
    const real = new Float64Array(n);
    const imag = new Float64Array(n);
    for (let i = 0; i < n; i++) real[i] = Math.cos((2 * Math.PI * freqBin * i) / n);
    fft(real, imag);
    const magnitudes = Array.from({ length: n }, (_, k) => Math.hypot(real[k]!, imag[k]!));
    const peakBins = magnitudes.map((m, i) => [i, m] as const).filter(([, m]) => m > 1);
    expect(peakBins.map(([i]) => i)).toEqual([freqBin, n - freqBin]);
  });

  it("reconstructs the original signal via fft then ifft, to floating-point precision", () => {
    const n = 32;
    const original = Array.from({ length: n }, (_, i) => Math.sin(i) * 3 - 1.5);
    const real = Float64Array.from(original);
    const imag = new Float64Array(n);
    fft(real, imag);
    ifft(real, imag);
    for (let i = 0; i < n; i++) {
      expect(real[i]).toBeCloseTo(original[i]!, 10);
      expect(imag[i]).toBeCloseTo(0, 10);
    }
  });

  it("throws for a non-power-of-2 length", () => {
    expect(() => fft(new Float64Array(10), new Float64Array(10))).toThrow(/power of 2/);
  });

  it("throws when real and imag lengths differ", () => {
    expect(() => fft(new Float64Array(8), new Float64Array(4))).toThrow(/same length/);
  });
});
