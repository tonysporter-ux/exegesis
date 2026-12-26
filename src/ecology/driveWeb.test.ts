import { describe, expect, it } from "vitest";
import {
  classifyAxisRegime,
  clamp01,
  computeRawUrgency,
  evaluateDriveWeb,
  type DriveAxisSpec,
  type DriveWebConfig,
} from "./driveWeb";

/**
 * This file has no upstream equivalent: in the source workspace
 * (see driveWeb.ts's header), drives.ts is only ever exercised
 * indirectly through plants.ts/animals.ts, never tested standalone.
 * These tests establish, on this engine alone, the properties this
 * project is actually relying on before anything is built on top of
 * it: clamping, the acute/surplus urgency shape, coupling, dominant-
 * axis selection, share normalization, and determinism.
 */

const HUNGER: DriveAxisSpec<"HUNGER" | "SAFETY"> = {
  id: "HUNGER",
  weight: 1,
  power: 1,
  epsilon: 0.05,
  surplusSlope: 0,
};

const SAFETY: DriveAxisSpec<"HUNGER" | "SAFETY"> = {
  id: "SAFETY",
  weight: 1,
  power: 1,
  epsilon: 0.05,
  surplusSlope: 0,
};

describe("clamp01", () => {
  it("clamps below 0, above 1, and passes through in-range values", () => {
    expect(clamp01(-5)).toBe(0);
    expect(clamp01(1.5)).toBe(1);
    expect(clamp01(0.42)).toBe(0.42);
  });

  it("maps any non-finite value (NaN or either Infinity) to 0", () => {
    // The finiteness check runs before the range check, so +Infinity
    // is NOT treated as "above range -> 1"; every non-finite input
    // maps to 0 alike.
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clamp01(Number.NEGATIVE_INFINITY)).toBe(0);
  });
});

describe("computeRawUrgency", () => {
  it("is 0 at full surplus (m = 1) when surplusSlope is 0", () => {
    expect(computeRawUrgency(1, HUNGER)).toBe(0);
  });

  it("spikes steeply as margin approaches 0 (acute deficit)", () => {
    const atHalf = computeRawUrgency(0.5, HUNGER);
    const nearZero = computeRawUrgency(0.01, HUNGER);
    // Deficit term is deficit / (m + eps)^power -- as m -> 0 this grows
    // without bound for power >= 1, so near-zero margin must dwarf the
    // half-margin urgency, not just exceed it slightly.
    expect(nearZero).toBeGreaterThan(atHalf * 5);
  });

  it("keeps a gentle positive slope in surplus when surplusSlope > 0", () => {
    const withSlope: DriveAxisSpec = { ...HUNGER, surplusSlope: 0.1 };
    // At m = 0.9 (surplus regime under the default 0.35 threshold),
    // the surplus-slope term should make urgency strictly positive.
    expect(computeRawUrgency(0.9, withSlope)).toBeGreaterThan(0);
  });

  it("never returns a negative value", () => {
    for (const m of [0, 0.1, 0.35, 0.5, 0.9, 1]) {
      expect(computeRawUrgency(m, HUNGER)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("classifyAxisRegime", () => {
  it("classifies below the threshold as acute and at/above as surplus", () => {
    expect(classifyAxisRegime(0.1)).toBe("acute");
    expect(classifyAxisRegime(0.35)).toBe("surplus");
    expect(classifyAxisRegime(0.9)).toBe("surplus");
  });

  it("honors a custom threshold", () => {
    expect(classifyAxisRegime(0.6, 0.7)).toBe("acute");
    expect(classifyAxisRegime(0.8, 0.7)).toBe("surplus");
  });
});

describe("evaluateDriveWeb", () => {
  const config: DriveWebConfig<"HUNGER" | "SAFETY"> = {
    axes: [HUNGER, SAFETY],
    couplings: [],
  };

  it("throws on an empty axis list", () => {
    expect(() =>
      evaluateDriveWeb({ axes: [], couplings: [] }, {}),
    ).toThrow();
  });

  it("picks the lower-margin (more deficient) axis as dominant", () => {
    const result = evaluateDriveWeb(config, { HUNGER: 0.1, SAFETY: 0.9 });
    expect(result.dominant).toBe("HUNGER");
  });

  it("normalizes shares to sum to 1 across axes", () => {
    const result = evaluateDriveWeb(config, { HUNGER: 0.2, SAFETY: 0.6 });
    const sum = result.shares.HUNGER + result.shares.SAFETY;
    expect(sum).toBeCloseTo(1, 10);
  });

  it("falls back to uniform shares when every axis has zero urgency", () => {
    // Full surplus on both axes with surplusSlope 0 drives urgency to
    // exactly 0 for every axis, which must not divide-by-zero into NaN.
    const result = evaluateDriveWeb(config, { HUNGER: 1, SAFETY: 1 });
    expect(result.shares.HUNGER).toBeCloseTo(0.5, 10);
    expect(result.shares.SAFETY).toBeCloseTo(0.5, 10);
  });

  it("lets a positive coupling amplify a target's urgency from a source's deficit", () => {
    const coupled: DriveWebConfig<"HUNGER" | "SAFETY"> = {
      axes: [HUNGER, SAFETY],
      couplings: [{ from: "HUNGER", to: "SAFETY", strength: 2 }],
    };
    const margins = { HUNGER: 0.1, SAFETY: 0.8 };
    const uncoupled = evaluateDriveWeb(config, margins);
    const withCoupling = evaluateDriveWeb(coupled, margins);
    expect(withCoupling.urgencies.SAFETY).toBeGreaterThan(
      uncoupled.urgencies.SAFETY,
    );
    // The margins themselves (the inputs) must be unaffected by coupling.
    expect(withCoupling.margins).toEqual(uncoupled.margins);
  });

  it("lets a negative coupling suppress a target's urgency, floored at 0", () => {
    const suppressing: DriveWebConfig<"HUNGER" | "SAFETY"> = {
      axes: [HUNGER, SAFETY],
      // Large negative strength against a near-zero-urgency source target.
      couplings: [{ from: "HUNGER", to: "SAFETY", strength: -1000 }],
    };
    const result = evaluateDriveWeb(suppressing, { HUNGER: 0.9, SAFETY: 1 });
    expect(result.urgencies.SAFETY).toBe(0);
  });

  it("ignores a self-referential coupling (from === to)", () => {
    const selfCoupled: DriveWebConfig<"HUNGER" | "SAFETY"> = {
      axes: [HUNGER, SAFETY],
      couplings: [{ from: "HUNGER", to: "HUNGER", strength: 5 }],
    };
    const margins = { HUNGER: 0.2, SAFETY: 0.8 };
    const result = evaluateDriveWeb(selfCoupled, margins);
    const baseline = evaluateDriveWeb(config, margins);
    expect(result.urgencies.HUNGER).toBe(baseline.urgencies.HUNGER);
  });

  it("is pure and deterministic: identical inputs give identical outputs", () => {
    const margins = { HUNGER: 0.37, SAFETY: 0.62 };
    const a = evaluateDriveWeb(config, margins);
    const b = evaluateDriveWeb(config, margins);
    expect(a).toEqual(b);
  });
});
