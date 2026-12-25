/**
 * Deterministic, seedable PRNG utilities.
 *
 * Every layer of EXEGESIS (IAS origin field, biology, language, NPC
 * psychology, world events) must be reproducible from a single root
 * seed — no layer may touch Math.random() or any other non-deterministic
 * source. This module is the one place randomness is allowed to exist.
 *
 * Usage pattern: derive a child seed per subsystem/node from the root
 * seed rather than sharing one RNG instance across subsystems. That way
 * re-running just the "language" layer with the same seed reproduces
 * identical results regardless of what else touched the RNG stream
 * before it.
 */

export type Seed = number;

/** A reproducible stream of pseudo-random numbers derived from a seed. */
export interface RngStream {
  readonly seed: Seed;
  /** Next float in [0, 1). */
  next(): number;
  /** Next integer in [min, max]. */
  nextInt(min: number, max: number): number;
  /** Pick one element of a non-empty array. */
  pick<T>(items: readonly T[]): T;
  /** Derive an independent child stream for a named sub-process. */
  child(label: string): RngStream;
}

// mulberry32: small, fast, good-enough statistical quality for simulation
// (not cryptographic) — chosen for simplicity and auditability over raw
// throughput.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a string hash — used to turn a label into a numeric seed offset. */
function hashLabel(label: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Box-Muller transform: one standard-normal (mean 0, variance 1) sample
 * from a uniform [0,1) stream. Guards against next() returning exactly 0
 * (log(0) is -Infinity), which mulberry32 can produce. Shared here so
 * every module that needs Gaussian-distributed variation (colored noise,
 * inherited trait variance, ...) draws from the one tested
 * implementation rather than each re-deriving its own. */
export function gaussian(rng: Pick<RngStream, "next">): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng.next();
  while (v === 0) v = rng.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function createRng(seed: Seed): RngStream {
  const next = mulberry32(seed);

  const stream: RngStream = {
    seed,
    next,
    nextInt(min: number, max: number): number {
      return min + Math.floor(next() * (max - min + 1));
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error("RngStream.pick: cannot pick from an empty array");
      }
      const item = items[stream.nextInt(0, items.length - 1)];
      return item as T;
    },
    child(label: string): RngStream {
      const childSeed = (seed ^ hashLabel(label)) >>> 0;
      return createRng(childSeed);
    },
  };

  return stream;
}
