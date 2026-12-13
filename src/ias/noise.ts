/**
 * Deterministic 2D value noise, built from scratch on top of the
 * seeded RNG rather than any external noise library. Keeping this
 * in-house (instead of e.g. simplex-noise from npm) matters here
 * specifically: the whole point of EXEGESIS is that a world is 100%
 * reproducible from its root seed, and a third-party noise library is
 * one more thing that would have to be audited for hidden
 * non-determinism (global state, platform-dependent float behavior).
 */

import type { RngStream } from "@core/rng";

export interface ValueNoise2D {
  /** Returns a value in roughly [-1, 1]. */
  sample(x: number, y: number): number;
}

function smootherstep(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Creates a periodic lattice of seeded scalar values and interpolates
 * smoothly between them — simple value noise, not gradient (Perlin)
 * noise, which is sufficient for a tendency field that just needs
 * organic-looking continuity, not directional derivatives. */
export function createValueNoise2D(
  rng: RngStream,
  latticeSize = 64,
): ValueNoise2D {
  const lattice = new Float64Array(latticeSize * latticeSize);
  for (let i = 0; i < lattice.length; i++) {
    lattice[i] = rng.next() * 2 - 1;
  }

  function latticeValue(ix: number, iy: number): number {
    const wrappedX = ((ix % latticeSize) + latticeSize) % latticeSize;
    const wrappedY = ((iy % latticeSize) + latticeSize) % latticeSize;
    return lattice[wrappedY * latticeSize + wrappedX] ?? 0;
  }

  return {
    sample(x: number, y: number): number {
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const tx = smootherstep(x - x0);
      const ty = smootherstep(y - y0);

      const v00 = latticeValue(x0, y0);
      const v10 = latticeValue(x0 + 1, y0);
      const v01 = latticeValue(x0, y0 + 1);
      const v11 = latticeValue(x0 + 1, y0 + 1);

      const top = lerp(v00, v10, tx);
      const bottom = lerp(v01, v11, tx);
      return lerp(top, bottom, ty);
    },
  };
}

export interface FractalNoiseOptions {
  /** Number of summed octaves. More = finer detail, slower. */
  readonly octaves?: number;
  /** Amplitude multiplier applied each octave (< 1 = higher octaves matter less). */
  readonly persistence?: number;
  /** Frequency multiplier applied each octave (> 1 = higher octaves are finer). */
  readonly lacunarity?: number;
  readonly baseFrequency?: number;
}

/** Sums multiple octaves of value noise into one organic-looking field,
 * normalized back to roughly [-1, 1] regardless of octave count. */
export function sampleFractal(
  noise: ValueNoise2D,
  x: number,
  y: number,
  options: FractalNoiseOptions = {},
): number {
  const octaves = options.octaves ?? 4;
  const persistence = options.persistence ?? 0.5;
  const lacunarity = options.lacunarity ?? 2;
  const baseFrequency = options.baseFrequency ?? 0.1;

  let amplitude = 1;
  let frequency = baseFrequency;
  let sum = 0;
  let maxAmplitude = 0;

  for (let o = 0; o < octaves; o++) {
    sum += noise.sample(x * frequency, y * frequency) * amplitude;
    maxAmplitude += amplitude;
    amplitude *= persistence;
    frequency *= lacunarity;
  }

  return maxAmplitude === 0 ? 0 : sum / maxAmplitude;
}
