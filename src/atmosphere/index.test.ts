import { describe, expect, it } from "vitest";
import {
  createAtmosphere,
  stepAtmosphere,
  ATMOSPHERE_RESOLUTION,
  REFORCING_INTERVAL_TICKS,
} from "./index";

describe("createAtmosphere", () => {
  it("produces a real resolution x resolution Gray-Scott field, already pattern-generated", () => {
    const atmo = createAtmosphere(1);
    expect(atmo.resolution).toBe(ATMOSPHERE_RESOLUTION);
    expect(atmo.field.u.length).toBe(ATMOSPHERE_RESOLUTION * ATMOSPHERE_RESOLUTION);
    expect(atmo.field.v.length).toBe(ATMOSPHERE_RESOLUTION * ATMOSPHERE_RESOLUTION);
    expect(atmo.tick).toBe(0);
  });

  it("is deterministic for the same seed", () => {
    const a = createAtmosphere(42);
    const b = createAtmosphere(42);
    expect(Array.from(a.field.u)).toEqual(Array.from(b.field.u));
    expect(Array.from(a.field.v)).toEqual(Array.from(b.field.v));
    expect(a.params).toEqual(b.params);
  });

  it("produces genuinely different fields for different seeds", () => {
    const a = createAtmosphere(1);
    const b = createAtmosphere(2);
    expect(Array.from(a.field.u)).not.toEqual(Array.from(b.field.u));
  });

  it("is not a uniform field after generation (real pattern formation occurred)", () => {
    const atmo = createAtmosphere(7);
    const first = atmo.field.v[0] ?? 0;
    const varied = Array.from(atmo.field.v).some((v) => Math.abs(v - first) > 1e-6);
    expect(varied).toBe(true);
  });
});

describe("stepAtmosphere", () => {
  it("advances tick by exactly one per call", () => {
    const atmo = createAtmosphere(3);
    stepAtmosphere(atmo);
    expect(atmo.tick).toBe(1);
    stepAtmosphere(atmo);
    expect(atmo.tick).toBe(2);
  });

  it("keeps field values finite and in [0, 1] over many steps, including several reforcing events", () => {
    const atmo = createAtmosphere(11);
    for (let i = 0; i < REFORCING_INTERVAL_TICKS * 3 + 10; i++) stepAtmosphere(atmo);
    for (const arr of [atmo.field.u, atmo.field.v]) {
      for (const v of arr) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it("is deterministic across many steps (same seed, same trajectory)", () => {
    const a = createAtmosphere(21);
    const b = createAtmosphere(21);
    for (let i = 0; i < REFORCING_INTERVAL_TICKS + 5; i++) {
      stepAtmosphere(a);
      stepAtmosphere(b);
    }
    expect(Array.from(a.field.u)).toEqual(Array.from(b.field.u));
    expect(Array.from(a.field.v)).toEqual(Array.from(b.field.v));
  });

  it("a reforcing event actually perturbs the field (not a no-op)", () => {
    const atmo = createAtmosphere(5);
    // Run up to just before the first reforcing tick.
    for (let i = 0; i < REFORCING_INTERVAL_TICKS - 1; i++) stepAtmosphere(atmo);
    const before = Array.from(atmo.field.v);
    stepAtmosphere(atmo); // this is the reforcing tick
    const after = Array.from(atmo.field.v);
    expect(atmo.tick % REFORCING_INTERVAL_TICKS).toBe(0);
    expect(after).not.toEqual(before);
  });
});
