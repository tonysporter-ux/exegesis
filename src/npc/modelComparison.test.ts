import { describe, expect, it } from "vitest";
import { bernoulliLogLikelihood, compareHypotheses, gaussianLogLikelihood, type Hypothesis } from "./modelComparison";

describe("bernoulliLogLikelihood", () => {
  it("matches a hand-computed value", () => {
    // P(true)=0.5 for every observation: log(0.5)*n regardless of outcomes.
    const ll = bernoulliLogLikelihood([true, false, true], [0.5, 0.5, 0.5]);
    expect(ll).toBeCloseTo(3 * Math.log(0.5), 10);
  });

  it("rewards a hypothesis whose predictions match the outcomes over one that doesn't", () => {
    const outcomes = [true, true, true, true, false];
    const goodFit = bernoulliLogLikelihood(outcomes, [0.9, 0.9, 0.9, 0.9, 0.1]);
    const badFit = bernoulliLogLikelihood(outcomes, [0.1, 0.1, 0.1, 0.1, 0.9]);
    expect(goodFit).toBeGreaterThan(badFit);
  });

  it("clamps exact 0/1 predictions instead of producing -Infinity", () => {
    // A certain prediction (1.0) contradicted once would otherwise make
    // log-likelihood exactly -Infinity -- clamping keeps it merely very
    // bad, not literally impossible to compare against other hypotheses.
    const ll = bernoulliLogLikelihood([true, true, false], [1, 1, 1]);
    expect(Number.isFinite(ll)).toBe(true);
    expect(ll).toBeLessThan(-15); // still a strong penalty for the one contradiction
  });

  it("throws on mismatched array lengths", () => {
    expect(() => bernoulliLogLikelihood([true, false], [0.5])).toThrow();
  });
});

describe("compareHypotheses", () => {
  it("picks the hypothesis with the better BIC when fit quality clearly differs", () => {
    const observations = [true, true, true, true, true, false, true, true, true, true];
    const hypotheses: Hypothesis<boolean>[] = [
      { name: "mostly-true", numParameters: 0, logLikelihood: (obs) => bernoulliLogLikelihood(obs, obs.map(() => 0.9)) },
      { name: "coin-flip", numParameters: 0, logLikelihood: (obs) => bernoulliLogLikelihood(obs, obs.map(() => 0.5)) },
    ];
    const result = compareHypotheses(observations, hypotheses);
    expect(result.bestByBic).toBe("mostly-true");
    expect(result.scores).toHaveLength(2);
  });

  it("penalizes an extra free parameter that doesn't earn back enough likelihood", () => {
    // Two hypotheses with IDENTICAL log-likelihood: the one with more
    // parameters must lose on BIC, since it bought nothing for its extra cost.
    const observations = [true, false, true, false];
    const hypotheses: Hypothesis<boolean>[] = [
      { name: "simple", numParameters: 0, logLikelihood: (obs) => bernoulliLogLikelihood(obs, obs.map(() => 0.5)) },
      { name: "complex", numParameters: 3, logLikelihood: (obs) => bernoulliLogLikelihood(obs, obs.map(() => 0.5)) },
    ];
    const result = compareHypotheses(observations, hypotheses);
    expect(result.bestByBic).toBe("simple");
    const simple = result.scores.find((s) => s.name === "simple")!;
    const complex = result.scores.find((s) => s.name === "complex")!;
    expect(simple.logLikelihood).toBeCloseTo(complex.logLikelihood, 10);
    expect(simple.bic).toBeLessThan(complex.bic);
  });

  it("throws on an empty observation set or an empty hypothesis set", () => {
    const hypotheses: Hypothesis<boolean>[] = [
      { name: "h", numParameters: 0, logLikelihood: (obs) => bernoulliLogLikelihood(obs, obs.map(() => 0.5)) },
    ];
    expect(() => compareHypotheses([], hypotheses)).toThrow();
    expect(() => compareHypotheses([true], [])).toThrow();
  });

  it("surfaces a clear error instead of a silent NaN when a hypothesis returns a non-finite log-likelihood", () => {
    const hypotheses: Hypothesis<boolean>[] = [{ name: "broken", numParameters: 0, logLikelihood: () => NaN }];
    expect(() => compareHypotheses([true], hypotheses)).toThrow(/non-finite/);
  });
});

describe("gaussianLogLikelihood", () => {
  it("matches a hand-computed value for a single observation", () => {
    // N(0, 1) density at x=0 is 1/sqrt(2*pi); log of that is a known constant.
    const ll = gaussianLogLikelihood([0], [0], 1);
    expect(ll).toBeCloseTo(-0.5 * Math.log(2 * Math.PI), 10);
  });

  it("is maximized (over predicted means, for fixed sigma) exactly at the true mean", () => {
    const observed = [5];
    const atTrueMean = gaussianLogLikelihood(observed, [5], 2);
    const offByOne = gaussianLogLikelihood(observed, [6], 2);
    const offByFive = gaussianLogLikelihood(observed, [10], 2);
    expect(atTrueMean).toBeGreaterThan(offByOne);
    expect(offByOne).toBeGreaterThan(offByFive);
  });

  it("rewards a hypothesis whose predictions match observed values over one that doesn't, same as the Bernoulli case", () => {
    const observed = [1.0, 2.0, 3.0, 4.0, 5.0];
    const goodFit = gaussianLogLikelihood(observed, observed, 0.5);
    const badFit = gaussianLogLikelihood(observed, [5, 4, 3, 2, 1], 0.5);
    expect(goodFit).toBeGreaterThan(badFit);
  });

  it("throws on mismatched array lengths or a non-positive sigma", () => {
    expect(() => gaussianLogLikelihood([1, 2], [1], 1)).toThrow();
    expect(() => gaussianLogLikelihood([1], [1], 0)).toThrow();
    expect(() => gaussianLogLikelihood([1], [1], -1)).toThrow();
  });

  it("is usable by the same generic compareHypotheses engine as bernoulliLogLikelihood, confirming it isn't genetics-specific", () => {
    const observed = [10.1, 9.9, 10.2, 9.8, 10.0];
    const hypotheses: Hypothesis<number>[] = [
      { name: "mean-10", numParameters: 0, logLikelihood: (obs) => gaussianLogLikelihood(obs, obs.map(() => 10), 1) },
      { name: "mean-0", numParameters: 0, logLikelihood: (obs) => gaussianLogLikelihood(obs, obs.map(() => 0), 1) },
    ];
    const result = compareHypotheses(observed, hypotheses);
    expect(result.bestByBic).toBe("mean-10");
  });
});
