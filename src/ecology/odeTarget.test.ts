import { describe, expect, it } from "vitest";
import { integrateTriTrophic, type TriTrophicParams } from "./odeTarget";

const BASE_PARAMS: TriTrophicParams = {
  r: 1.0,
  K: 100,
  a1: 0.02,
  h1: 0.1,
  e1: 0.5,
  m1: 0.1,
  a2: 0.02,
  h2: 0.1,
  e2: 0.5,
  m2: 0.1,
};

describe("integrateTriTrophic", () => {
  it("with H=0, P=0, reduces to the closed-form logistic curve", () => {
    const steps = 300;
    const dt = 0.01;
    const R0 = 10;
    const trajectory = integrateTriTrophic(BASE_PARAMS, { R: R0, H: 0, P: 0 }, dt, steps);
    const t = steps * dt;
    const closedForm = BASE_PARAMS.K / (1 + ((BASE_PARAMS.K - R0) / R0) * Math.exp(-BASE_PARAMS.r * t));
    expect(trajectory[trajectory.length - 1]!.R).toBeCloseTo(closedForm, 5);
  });

  it("never produces a negative population", () => {
    const trajectory = integrateTriTrophic(BASE_PARAMS, { R: 50, H: 10, P: 5 }, 0.01, 20000);
    for (const state of trajectory) {
      expect(state.R).toBeGreaterThanOrEqual(0);
      expect(state.H).toBeGreaterThanOrEqual(0);
      expect(state.P).toBeGreaterThanOrEqual(0);
    }
  });

  it("includes the initial state at index 0", () => {
    const initial = { R: 7, H: 3, P: 1 };
    const trajectory = integrateTriTrophic(BASE_PARAMS, initial, 0.01, 10);
    expect(trajectory[0]).toEqual(initial);
    expect(trajectory.length).toBe(11);
  });

  // The real, named, well-known phenomenon this model is supposed to
  // reproduce ("the paradox of enrichment", Rosenzweig 1971): raising
  // the resource's carrying capacity destabilizes an otherwise-stable
  // equilibrium into growing oscillations. This is checked directly,
  // not assumed -- confirms the integrator reproduces known qualitative
  // dynamics, not just "doesn't crash."
  it("shows the paradox of enrichment: raising K grows the herbivore oscillation amplitude", () => {
    const enrichmentParams = { r: 1.0, a1: 0.05, h1: 0.5, e1: 0.5, m1: 0.1, a2: 0.05, h2: 0.5, e2: 0.5, m2: 0.1 };
    const amplitudeAt = (K: number) => {
      const trajectory = integrateTriTrophic(
        { ...enrichmentParams, K },
        { R: K * 0.5, H: 5, P: 2 },
        0.01,
        60000,
      );
      const tail = trajectory.slice(-2000).map((s) => s.H);
      return Math.max(...tail) - Math.min(...tail);
    };

    const lowK = amplitudeAt(10);
    const midK = amplitudeAt(30);
    const highK = amplitudeAt(50);

    expect(lowK).toBeLessThan(0.01); // effectively stable
    expect(midK).toBeGreaterThan(lowK);
    expect(highK).toBeGreaterThan(midK);
  });
});
