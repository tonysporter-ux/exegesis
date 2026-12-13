import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "./index";

function makeOptions(seed: number, resolution = 24) {
  return {
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution,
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
    const field = generateOriginField(makeOptions(7, 16));
    expect(field.resolution).toBe(16);
    expect(field.channels.density.length).toBe(16 * 16);
    expect(field.channels.energy.length).toBe(16 * 16);
    expect(field.channels.cohesion.length).toBe(16 * 16);
    expect(field.channels.volatility.length).toBe(16 * 16);
  });

  it("individuates at least one glob across a sample of seeds", () => {
    // Not every single seed is guaranteed to clear the friction
    // threshold, but across a reasonable sample at least some should,
    // proving the individuation step actually does something rather
    // than silently always returning an empty list.
    let totalGlobs = 0;
    for (let seed = 0; seed < 10; seed++) {
      const field = generateOriginField(makeOptions(seed));
      totalGlobs += field.globs.length;
    }
    expect(totalGlobs).toBeGreaterThan(0);
  });

  it("glob centroids and sizes are within the grid bounds", () => {
    let checked = 0;
    for (let seed = 0; seed < 10; seed++) {
      const field = generateOriginField(makeOptions(seed));
      for (const glob of field.globs) {
        expect(glob.centroidX).toBeGreaterThanOrEqual(0);
        expect(glob.centroidX).toBeLessThan(field.resolution);
        expect(glob.centroidY).toBeGreaterThanOrEqual(0);
        expect(glob.centroidY).toBeLessThan(field.resolution);
        expect(glob.size).toBeGreaterThan(0);
        expect(glob.size).toBeLessThanOrEqual(field.resolution * field.resolution);
        expect(glob.stability).toBeGreaterThan(0);
        expect(glob.stability).toBeLessThanOrEqual(1);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
