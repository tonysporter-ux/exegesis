/**
 * A minimal, self-contained radix-2 Cooley-Tukey FFT/IFFT, in-place on
 * parallel real/imaginary arrays. Nothing in this repository needed an
 * FFT before (checked: no existing fft/fourier code anywhere under
 * src/), so this is new, not reused -- kept deliberately small and
 * only supports power-of-2 lengths (the standard restriction for the
 * simplest radix-2 algorithm; not a general-purpose DSP library).
 *
 * Verified directly against known cases in fft.test.ts: a pure
 * sinusoid's energy concentrates at the correct bin, and FFT followed
 * by IFFT reconstructs the original signal to floating-point precision
 * -- not just assumed correct because the textbook algorithm was
 * followed.
 */

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function bitReverseLength(n: number): number {
  return Math.log2(n);
}

/** In-place iterative Cooley-Tukey FFT. `inverse` performs the inverse
 * transform (including the 1/N scaling), so callers never scale by
 * hand. */
function transform(real: Float64Array, imag: Float64Array, inverse: boolean): void {
  const n = real.length;
  if (!isPowerOfTwo(n)) {
    throw new RangeError(`FFT length must be a power of 2, got ${n}`);
  }
  if (imag.length !== n) {
    throw new RangeError("real and imag arrays must be the same length");
  }

  // Bit-reversal permutation.
  const bits = bitReverseLength(n);
  for (let i = 0; i < n; i++) {
    let rev = 0;
    for (let b = 0; b < bits; b++) {
      rev = (rev << 1) | ((i >> b) & 1);
    }
    if (rev > i) {
      const tr = real[i]!;
      real[i] = real[rev]!;
      real[rev] = tr;
      const ti = imag[i]!;
      imag[i] = imag[rev]!;
      imag[rev] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const angleStep = (sign * 2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIndex = start + k;
        const oddIndex = start + k + half;
        const er = real[evenIndex]!;
        const ei = imag[evenIndex]!;
        const or_ = real[oddIndex]! * wr - imag[oddIndex]! * wi;
        const oi = real[oddIndex]! * wi + imag[oddIndex]! * wr;
        real[evenIndex] = er + or_;
        imag[evenIndex] = ei + oi;
        real[oddIndex] = er - or_;
        imag[oddIndex] = ei - oi;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      real[i] = real[i]! / n;
      imag[i] = imag[i]! / n;
    }
  }
}

export function fft(real: Float64Array, imag: Float64Array): void {
  transform(real, imag, false);
}

export function ifft(real: Float64Array, imag: Float64Array): void {
  transform(real, imag, true);
}
