import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "./index";

// Smaller resolution and fewer steps than production defaults (32,
// 2500) purely for test speed. Determinism, bounds, and the
// degenerate-case guard don't depend on patterns being fully
// converged -- see the empirical step/resolution tuning recorded in
// ias/index.ts's module comments for the production defaults.
function makeOptions(seed: number, resolution = 24, steps = 800) {
  return {
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution,
    steps,
  };
}

describe("generateOriginField", () => {
  it("is fully deterministic for a given seed", () => {
    const fieldA = generateOriginField(makeOptions(42));
    const fieldB = generateOriginField(makeOptions(42));

    for (const channel of ["density", "energy", "cohesion", "volatility"] as const) {
      expect(Array.from(fieldA.channels[channel])).toEqual(
        Array.from(fieldB.channels[channel]),
      );
    }
    expect(fieldA.globs).toEqual(fieldB.globs);
  });

  it("different seeds produce different fields", () => {
    const fieldA = generateOriginField(makeOptions(1));
    const fieldB = generateOriginField(makeOptions(2));
    expect(Array.from(fieldA.channels.density)).not.toEqual(
      Array.from(fieldB.channels.density),
    );
  });

  it("produces channel grids of the requested resolution", () => {
    const field = generateOriginField(makeOptions(7, 16, 400));
    expect(field.resolution).toBe(16);
    expect(field.channels.density.length).toBe(16 * 16);
    expect(field.channels.energy.length).toBe(16 * 16);
    expect(field.channels.cohesion.length).toBe(16 * 16);
    expect(field.channels.volatility.length).toBe(16 * 16);
  });

  it("channel values stay within the Gray-Scott concentration range [0, 1]", () => {
    // Unlike the earlier noise-based placeholder, these values come
    // from a real simulation with its own dynamics -- worth asserting
    // the solver hasn't numerically blown up (see the dt/diffusion
    // stability discussion in ias/index.ts's module comments).
    const field = generateOriginField(makeOptions(3));
    for (const channel of ["density", "energy", "cohesion", "volatility"] as const) {
      for (const value of field.channels[channel]) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it("individuates at least one glob across a sample of seeds", () => {
    // Not every seed's coupling produces a sustained, correlated
    // pattern -- some legitimately individuate into nothing (see the
    // MIN_FRICTION_STD guard). Across a reasonable sample, at least
    // some should, proving individuation does something real.
    let totalGlobs = 0;
    for (let seed = 0; seed < 12; seed++) {
      const field = generateOriginField(makeOptions(seed));
      totalGlobs += field.globs.length;
    }
    expect(totalGlobs).toBeGreaterThan(0);
  });

  it("some seeds legitimately individuate into zero globs", () => {
    // This is the degenerate-case guard doing its job, not a bug: a
    // flat (undeveloped) friction field should produce no globs, never
    // one glob spanning the entire grid. Asserting the zero case
    // actually occurs (not just that it's handled) across this seed
    // sample.
    let sawZero = false;
    for (let seed = 0; seed < 12; seed++) {
      const field = generateOriginField(makeOptions(seed));
      if (field.globs.length === 0) sawZero = true;
    }
    expect(sawZero).toBe(true);
  });

  it("never returns a single glob spanning the entire grid", () => {
    // The specific failure mode this guards against: a near-zero-
    // variance friction field spuriously selecting every cell as one
    // "glob". That would show up as exactly one glob whose size equals
    // the full resolution^2.
    for (let seed = 0; seed < 12; seed++) {
      const field = generateOriginField(makeOptions(seed));
      if (field.globs.length === 1) {
        expect(field.globs[0]?.size).toBeLessThan(field.resolution * field.resolution);
      }
    }
  });

  it("glob centroids and sizes are within the grid bounds", () => {
    let checked = 0;
    for (let seed = 0; seed < 12; seed++) {
      const field = generateOriginField(makeOptions(seed));
      for (const glob of field.globs) {
        expect(glob.centroidX).toBeGreaterThanOrEqual(0);
        expect(glob.centroidX).toBeLessThan(field.resolution);
        expect(glob.centroidY).toBeGreaterThanOrEqual(0);
        expect(glob.centroidY).toBeLessThan(field.resolution);
        expect(glob.size).toBeGreaterThan(0);
        expect(glob.size).toBeLessThanOrEqual(field.resolution * field.resolution);
        // 0 is a legitimate value here -- it means the glob fully
        // dissolved under the persistence check (see computePersistence),
        // not that something went wrong.
        expect(glob.stability).toBeGreaterThanOrEqual(0);
        expect(glob.stability).toBeLessThanOrEqual(1);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("stability actually discriminates (persistence check, not a saturated snapshot statistic)", () => {
    // The previous stability metric (intra-region friction variance)
    // saturated near 1.0 for nearly every glob regardless of whether it
    // was real structure. The persistence-based replacement should
    // produce a real spread of values across a seed sample -- not
    // every glob surviving, and not every glob dissolving.
    const stabilities: number[] = [];
    for (let seed = 0; seed < 20; seed++) {
      const field = generateOriginField(makeOptions(seed));
      for (const glob of field.globs) stabilities.push(glob.stability);
    }
    expect(stabilities.length).toBeGreaterThan(0);
    const distinctValues = new Set(stabilities.map((s) => s.toFixed(2)));
    expect(distinctValues.size).toBeGreaterThan(1);
  });
});
