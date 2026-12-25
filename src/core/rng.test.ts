import { describe, expect, it } from "vitest";
import { createRng, gaussian } from "./rng";

describe("createRng", () => {
  it("is deterministic: same seed produces the same sequence", () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 5 }, () => a.next());
    const seqB = Array.from({ length: 5 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it("different seeds produce different sequences", () => {
    const a = createRng(1);
    const b = createRng(2);
    expect(a.next()).not.toEqual(b.next());
  });

  it("child streams are deterministic per label", () => {
    const root1 = createRng(7);
    const root2 = createRng(7);
    const childA = root1.child("language");
    const childB = root2.child("language");
    expect(childA.next()).toEqual(childB.next());
  });

  it("different child labels diverge from the same root", () => {
    const root = createRng(7);
    const lang = root.child("language");
    const bio = root.child("biology");
    expect(lang.next()).not.toEqual(bio.next());
  });

  it("nextInt stays within bounds", () => {
    const rng = createRng(99);
    for (let i = 0; i < 100; i++) {
      const n = rng.nextInt(3, 8);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(8);
    }
  });
});

describe("gaussian", () => {
  it("produces samples with ~0 mean and ~1 variance over a large draw", () => {
    const rng = createRng(123);
    const samples = Array.from({ length: 20000 }, () => gaussian(rng));
    const mean = samples.reduce((sum, v) => sum + v, 0) / samples.length;
    const variance = samples.reduce((sum, v) => sum + (v - mean) ** 2, 0) / samples.length;
    expect(mean).toBeCloseTo(0, 1);
    expect(variance).toBeCloseTo(1, 1);
  });

  it("is deterministic for a given rng state", () => {
    const a = gaussian(createRng(55));
    const b = gaussian(createRng(55));
    expect(a).toBe(b);
  });
});
