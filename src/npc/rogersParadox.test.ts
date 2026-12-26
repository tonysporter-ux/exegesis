/**
 * PROVENANCE: ported verbatim (no logic changes) from the same source
 * as `rogersParadox.ts` (see its header) --
 * `rogers-paradox.test.ts` on `exegesis-unified`'s `drive-web-w1`
 * branch.
 */

import { describe, expect, it } from "vitest";
import { runRogersParadoxExperiment, verifyPhysicalLeanToSkill } from "./rogersParadox";

describe("Rogers' paradox — rare multi-step lashed lean-to skill across 3 generations", () => {
  it("target 4-step skill is physically valid in BodySegment geometry layer", () => {
    const p = verifyPhysicalLeanToSkill();
    expect(p.carries).toBe(true);
    expect(p.leanHolds).toBe(true);
    expect(p.lashStrengthN).toBeGreaterThan(200);
    expect(p.rainBlock).toBeGreaterThan(0.75);
    expect(p.windBlock).toBeGreaterThan(0);
  });

  it("v7 copying beats solo learners on spread & 3-generation retention (40 seeds)", () => {
    const solo = runRogersParadoxExperiment("solo", 40, 20, 240);
    const copy = runRogersParadoxExperiment("v7_copy", 40, 20, 240);
    expect(copy.genRetention[1]).toBeGreaterThan(solo.genRetention[1]);
    expect(copy.genRetention[2]).toBeGreaterThan(solo.genRetention[2]);
  });
});
