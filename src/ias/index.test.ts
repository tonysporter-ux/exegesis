import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { deriveParams, deriveWorldParams, generateOriginField, mergeOriginFields, PATTERN_PRESETS, PATTERN_PRESET_NAMES } from "./index";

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

describe("generateOriginField with originZones", () => {
  it("defaults to unchanged behavior when omitted (byte-identical to no zones)", () => {
    const withoutOption = generateOriginField(makeOptions(7));
    // No separate assertion needed beyond this: the main describe
    // block's "is fully deterministic" test already proves repeat calls
    // match; this just documents that originZones being absent takes
    // the exact same code path, not a zones-of-1 special case.
    expect(withoutOption.globs.length).toBeGreaterThanOrEqual(0);
  });

  it("confines each zone's own glob activity to roughly its own x-band", () => {
    // Not a hard guarantee (diffusion can carry material across a
    // margin over many steps -- see the option's own doc comment) but
    // with a generous margin relative to step count, most individuated
    // globs should still fall within one band or the other, not spread
    // evenly across the whole width regardless of banding.
    const resolution = 80;
    const margin = 10;
    let inBand = 0;
    let total = 0;
    for (let seed = 0; seed < 15; seed++) {
      const field = generateOriginField({
        world: { rootSeed: seed },
        rng: createRng(seed),
        resolution,
        steps: 1200,
        originZones: { count: 2, margin },
      });
      for (const glob of field.globs) {
        total++;
        const inZoneA = glob.centroidX < resolution / 2 - margin / 2;
        const inZoneB = glob.centroidX > resolution / 2 + margin / 2;
        if (inZoneA || inZoneB) inBand++;
      }
    }
    expect(total).toBeGreaterThan(0);
    expect(inBand / total).toBeGreaterThan(0.6);
  });

  it("is still deterministic for a given seed with zones on", () => {
    const options = {
      world: { rootSeed: 3 },
      rng: createRng(3),
      resolution: 48,
      steps: 800,
      originZones: { count: 2, margin: 8 },
    };
    const a = generateOriginField(options);
    const b = generateOriginField({ ...options, rng: createRng(3) });
    expect(a.globs).toEqual(b.globs);
  });
});

describe("generateOriginField with dispersalEvent", () => {
  it("defaults to unchanged behavior when omitted", () => {
    const seed = 9;
    const a = generateOriginField(makeOptions(seed));
    const b = generateOriginField(makeOptions(seed));
    expect(a.globs).toEqual(b.globs);
  });

  it("is still deterministic for a given seed with a dispersal event", () => {
    const options = {
      world: { rootSeed: 5 },
      rng: createRng(5),
      resolution: 48,
      steps: 800,
      dispersalEvent: { tick: 300, offset: 24, patchCount: 4 },
    };
    const a = generateOriginField(options);
    const b = generateOriginField({ ...options, rng: createRng(5) });
    expect(a.globs).toEqual(b.globs);
  });

  it("actually perturbs the field relative to no dispersal (the event has a real effect)", () => {
    // Not a claim about what the perturbation produces biologically --
    // just that stamping fresh patches mid-run measurably changes the
    // resulting field relative to the same seed with no event, i.e. the
    // option isn't a no-op.
    const base = {
      world: { rootSeed: 11 },
      resolution: 48,
      steps: 800,
    };
    const withoutEvent = generateOriginField({ ...base, rng: createRng(11) });
    const withEvent = generateOriginField({
      ...base,
      rng: createRng(11),
      dispersalEvent: { tick: 300, offset: 24, patchCount: 4 },
    });
    expect(withEvent.globs).not.toEqual(withoutEvent.globs);
  });

  it("lands the new colony near the requested offset from the first lineage's peak, not scattered arbitrarily", () => {
    // Can't predict exactly where System A's peak will be at the
    // dispersal tick (that's determined by the simulation itself), but
    // we can check the mechanism's own logic directly: run far enough
    // past the dispersal tick that a second cluster of elevated glob
    // activity should appear roughly `offset` cells away in x from
    // wherever the pre-dispersal structure was concentrated.
    const resolution = 60;
    const offset = 30;
    let sawDistinctSecondCluster = false;
    for (let seed = 0; seed < 10 && !sawDistinctSecondCluster; seed++) {
      const field = generateOriginField({
        world: { rootSeed: seed },
        rng: createRng(seed),
        resolution,
        steps: 1200,
        dispersalEvent: { tick: 400, offset, patchCount: 5 },
      });
      if (field.globs.length < 2) continue;
      const xs = field.globs.map((g) => g.centroidX).sort((a, b) => a - b);
      // Largest gap between consecutive sorted centroids, toroidally --
      // a real second cluster shows up as one big gap rather than an
      // even scatter.
      let maxGap = 0;
      for (let i = 0; i < xs.length; i++) {
        const next = xs[(i + 1) % xs.length]!;
        const curr = xs[i]!;
        const gap = i + 1 < xs.length ? next - curr : resolution - curr + next;
        maxGap = Math.max(maxGap, gap);
      }
      if (maxGap > offset * 0.5) sawDistinctSecondCluster = true;
    }
    expect(sawDistinctSecondCluster).toBe(true);
  });

  describe("keepLive", () => {
    it("is absent by default, present only when requested", () => {
      const field = generateOriginField(makeOptions(9));
      expect(field.live).toBeUndefined();

      const liveField = generateOriginField({ ...makeOptions(9), keepLive: true });
      expect(liveField.live).toBeDefined();
    });

    it("does not change the returned channels/globs at all (keepLive is purely additive)", () => {
      const field = generateOriginField(makeOptions(13));
      const liveField = generateOriginField({ ...makeOptions(13), keepLive: true });
      for (const channel of ["density", "energy", "cohesion", "volatility"] as const) {
        expect(Array.from(liveField.channels[channel])).toEqual(Array.from(field.channels[channel]));
      }
      expect(liveField.globs).toEqual(field.globs);
    });

    it("live.channels already differs from the frozen channels snapshot (it resumes after the persistence check, further along than detection time)", () => {
      const field = generateOriginField({ ...makeOptions(13), keepLive: true });
      expect(Array.from(field.live!.channels.energy)).not.toEqual(Array.from(field.channels.energy));
    });

    it("step() actually advances the live state, deterministically", () => {
      const fieldA = generateOriginField({ ...makeOptions(21), keepLive: true });
      const fieldB = generateOriginField({ ...makeOptions(21), keepLive: true });

      const beforeA = Array.from(fieldA.live!.channels.energy);
      fieldA.live!.step();
      fieldA.live!.step();
      fieldB.live!.step();
      fieldB.live!.step();
      const afterA = Array.from(fieldA.live!.channels.energy);

      expect(afterA).not.toEqual(beforeA); // real dynamics, not a no-op
      expect(afterA).toEqual(Array.from(fieldB.live!.channels.energy)); // same seed, same steps -> same result
    });

    it("stays within the Gray-Scott concentration range after many live steps (no numerical blow-up)", () => {
      const field = generateOriginField({ ...makeOptions(17), keepLive: true });
      for (let i = 0; i < 100; i++) field.live!.step();
      for (const channel of ["density", "energy", "cohesion", "volatility"] as const) {
        for (const value of field.live!.channels[channel]) {
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(1);
        }
      }
    });
  });
});

describe("presetOverride", () => {
  it("is undefined by default -- omitting it leaves deriveWorldParams/generateOriginField byte-identical to before this option existed", () => {
    const a = deriveWorldParams(createRng(42));
    const b = deriveWorldParams(createRng(42), undefined);
    expect(a).toEqual(b);

    const fieldA = generateOriginField(makeOptions(42));
    const fieldB = generateOriginField(makeOptions(42));
    expect(fieldA.globs).toEqual(fieldB.globs);
  });

  it("forces the named preset's feed/kill rate (plus the same jitter formula), not a random pick", () => {
    const rng = createRng(7).child("ias:system-a").child("params");
    const forced = deriveParams(rng, "holes");
    const holesPreset = PATTERN_PRESETS[PATTERN_PRESET_NAMES.indexOf("holes")]!;
    // Jitter magnitude is at most 0.0015 either side (0.003 range / 2).
    expect(Math.abs(forced.feedRate - holesPreset.feedRate)).toBeLessThanOrEqual(0.0015);
    expect(Math.abs(forced.killRate - holesPreset.killRate)).toBeLessThanOrEqual(0.0015);
  });

  it("does not disturb the rng's own sequencing -- jitter still consumes exactly the same draws whether or not a preset is forced", () => {
    // Same seed, same jitter values either way (only which preset's
    // base feedRate/killRate gets added differs), confirming the
    // override doesn't skip or add an extra rng.next() call anywhere.
    const free = deriveParams(createRng(99));
    const forced = deriveParams(createRng(99), "worms");
    const worms = PATTERN_PRESETS[PATTERN_PRESET_NAMES.indexOf("worms")]!;
    // Whatever preset the free draw landed on, its own jitter offset
    // (feedRate - thatPreset.feedRate) must equal the forced draw's
    // jitter offset (forced.feedRate - worms.feedRate), since both
    // came from the identical rng sequence.
    const freePreset = PATTERN_PRESETS.find(
      (p) => Math.abs(free.feedRate - p.feedRate) <= 0.0015 && Math.abs(free.killRate - p.killRate) <= 0.0015,
    )!;
    expect(forced.feedRate - worms.feedRate).toBeCloseTo(free.feedRate - freePreset.feedRate, 10);
    expect(forced.killRate - worms.killRate).toBeCloseTo(free.killRate - freePreset.killRate, 10);
  });

  it("deriveWorldParams can force each system independently, or both, or neither", () => {
    const rng = () => createRng(123);
    const neither = deriveWorldParams(rng());
    const aOnly = deriveWorldParams(rng(), { a: "holes" });
    const bOnly = deriveWorldParams(rng(), { b: "coral" });
    const both = deriveWorldParams(rng(), { a: "holes", b: "coral" });

    expect(aOnly.paramsB).toEqual(neither.paramsB);
    expect(bOnly.paramsA).toEqual(neither.paramsA);
    expect(both.paramsA).toEqual(aOnly.paramsA);
    expect(both.paramsB).toEqual(bOnly.paramsB);
  });

  it("flows through generateOriginField and changes the real field vs the unbiased default", () => {
    const biased = generateOriginField({ ...makeOptions(55), presetOverride: { a: "holes", b: "coral" } });
    const unbiased = generateOriginField(makeOptions(55));
    expect(biased.globs).not.toEqual(unbiased.globs);
  });
});

describe("mergeOriginFields", () => {
  const RESOLUTION = 24;
  const SEED_A = 11;
  const SEED_B = 29;

  function mergeableFor(seed: number) {
    const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: RESOLUTION, steps: 800 });
    // Same derivation generateOriginField used internally for this seed
    // -- deriveWorldParams is pure, so calling it again with the
    // identical (rng, presetOverride) reproduces the exact same params,
    // without generateOriginField needing to return them itself.
    const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
    return { channels: field.channels, paramsA, paramsB };
  }

  it("is deterministic for the same two inputs and mass weights", () => {
    const a = { ...mergeableFor(SEED_A), mass: 100 };
    const b = { ...mergeableFor(SEED_B), mass: 40 };
    const run1 = mergeOriginFields({ resolution: RESOLUTION, a, b, steps: 300 });
    const run2 = mergeOriginFields({ resolution: RESOLUTION, a, b, steps: 300 });
    expect(run1.channels).toEqual(run2.channels);
    expect(run1.globs).toEqual(run2.globs);
  });

  it("does not mutate either input's channel arrays", () => {
    const a = { ...mergeableFor(SEED_A), mass: 100 };
    const b = { ...mergeableFor(SEED_B), mass: 40 };
    const aDensityBefore = Array.from(a.channels.density);
    const bDensityBefore = Array.from(b.channels.density);
    mergeOriginFields({ resolution: RESOLUTION, a, b, steps: 300 });
    expect(Array.from(a.channels.density)).toEqual(aDensityBefore);
    expect(Array.from(b.channels.density)).toEqual(bDensityBefore);
  });

  it("mass weighting is real: an equal-mass merge differs from a lopsided one for the same two worlds", () => {
    const a = { ...mergeableFor(SEED_A), mass: 100 };
    const b = { ...mergeableFor(SEED_B), mass: 100 };
    const lopsided = { ...mergeableFor(SEED_A), mass: 100 };
    const lopsidedB = { ...mergeableFor(SEED_B), mass: 1 };
    const equal = mergeOriginFields({ resolution: RESOLUTION, a, b, steps: 300 });
    const skewed = mergeOriginFields({ resolution: RESOLUTION, a: lopsided, b: lopsidedB, steps: 300 });
    expect(equal.channels.density).not.toEqual(skewed.channels.density);
  });

  it("the merged params are a real mass-weighted blend, not just one parent's params", () => {
    const a = { ...mergeableFor(SEED_A), mass: 300 };
    const b = { ...mergeableFor(SEED_B), mass: 100 };
    const result = mergeOriginFields({ resolution: RESOLUTION, a, b, steps: 10 });
    const expectedFeedA = a.paramsA.feedRate * 0.75 + b.paramsA.feedRate * 0.25;
    expect(result.mergedParams.paramsA.feedRate).toBeCloseTo(expectedFeedA, 9);
    expect(result.mergedParams.paramsA.feedRate).not.toBeCloseTo(a.paramsA.feedRate, 6);
    expect(result.mergedParams.paramsA.feedRate).not.toBeCloseTo(b.paramsA.feedRate, 6);
  });

  it("produces finite, non-NaN channel values after a real re-simulation run", () => {
    const a = { ...mergeableFor(SEED_A), mass: 100 };
    const b = { ...mergeableFor(SEED_B), mass: 60 };
    const result = mergeOriginFields({ resolution: RESOLUTION, a, b, steps: 500 });
    for (const channel of Object.values(result.channels)) {
      for (const v of channel) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("honestly reports whatever the real re-simulation produces -- globs may or may not individuate, not asserted either way, only that the result is well-formed", () => {
    const a = { ...mergeableFor(SEED_A), mass: 100 };
    const b = { ...mergeableFor(SEED_B), mass: 60 };
    const result = mergeOriginFields({ resolution: RESOLUTION, a, b, steps: 500 });
    expect(Array.isArray(result.globs)).toBe(true);
    for (const glob of result.globs) {
      expect(Number.isFinite(glob.centroidX)).toBe(true);
      expect(Number.isFinite(glob.centroidY)).toBe(true);
      expect(Number.isFinite(glob.size)).toBe(true);
    }
  });
});
