import { describe, expect, it } from "vitest";
import { createLab, diagnostics, stepLab } from "./cloud-lab";

describe("two-cloud physical substrate", () => {
  it("reproduces identical trajectories from an identical seed", () => {
    const a = createLab(42, 24), b = createLab(42, 24);
    stepLab(a, 20); stepLab(b, 20);
    expect(a).toEqual(b);
    expect(createLab(43, 24).particles).not.toEqual(a.particles);
  });
  it("conserves particle identity, total mass and momentum", () => {
    const lab = createLab(17, 32);
    const before = diagnostics(lab);
    stepLab(lab, 100);
    const after = diagnostics(lab);
    expect(lab.particles.map(p => p.id)).toEqual(Array.from({ length: 32 }, (_, i) => i));
    expect(after.mass).toBeCloseTo(before.mass, 12);
    for (let i = 0; i < 3; i++) expect(after.momentum[i]!).toBeCloseTo(before.momentum[i]!, 9);
    expect(Math.abs(after.energy - before.energy)).toBeLessThan(0.01);
  });
  it("rejects invalid particle counts and excessive step requests", () => {
    expect(() => createLab(5, 3)).toThrow();
    expect(() => createLab(5, 402)).toThrow();
    expect(() => stepLab(createLab(5, 2), -1)).toThrow();
  });
});
