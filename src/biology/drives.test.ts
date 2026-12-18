import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "@ias/index";
import type { FieldChannelName, IndividuatedGlob, OriginField } from "@core/types";
import { findLecaCandidateNiches, type LecaCandidateNiche } from "./leca";
import { groupIntoOrganisms, type Organism, type ProximityField } from "./sexual-reproduction";
import { computeDrive, type LightOptions } from "./drives";
import { insolationAt } from "@cosmos/index";

// Same real-world construction every multigen survey script and
// sapience.test.ts use (resolution 70, mutualCoupling true,
// interferenceKind "kill", a dedicated 2-zone originZones split) -- the
// established fixture convention for a real, non-synthetic world in
// this project, reused here rather than a blind search.
function fieldFor(seed: number): OriginField {
  return generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution: 70,
    mutualCoupling: true,
    interferenceKind: "kill",
    originZones: { count: 2, margin: 5 },
  });
}

function glob(id: number, centroidX: number, centroidY: number, size: number, stability: number): IndividuatedGlob {
  return { id, centroidX, centroidY, size, dominantChannel: "density", stability };
}

function leca(globId: number, coreSystem: "A" | "B"): LecaCandidateNiche {
  return { globId, coreSystem, shellSystem: coreSystem === "A" ? "B" : "A" };
}

const RESOLUTION = 100;

/**
 * One synthetic field exercising all three drive components at once,
 * rather than three separate throwaway fixtures: each component reads
 * an independent slice of the same input (coreSystem+position+channels
 * for sustenance; stability for integrity; size+distance for social),
 * so one field can carry a clean, hand-checkable prediction for each.
 *
 *  - "me" (ids 1,2): differing stability (0.9, 0.3) for integrity;
 *    coreSystem "A" for sustenance.
 *  - "big" (ids 3,4): 16x me's per-member size, close enough to be a
 *    real encounter-range candidate (per groupIntoOrganisms'/
 *    findSexualReproductionCandidates' own proximity math, not
 *    guessed) but far enough not to merge into one organism with "me".
 *  - "peer" (ids 5,6): same size as "me", also a real candidate.
 *
 * density is a pure x-gradient (channel value == x), energy/cohesion/
 * volatility flat, so an "A"-core member's sustenance gradient has an
 * exactly predictable value: dx = 1, dy = 0 at every interior cell.
 */
function driveFixture(withChannels: boolean): {
  field: ProximityField & { channels?: Readonly<Record<FieldChannelName, Float64Array>> };
  lecaCandidates: LecaCandidateNiche[];
  me: Organism;
} {
  const globs: IndividuatedGlob[] = [
    glob(1, 10, 50, Math.PI, 0.9),
    glob(2, 11, 50, Math.PI, 0.3),
    glob(3, 30, 50, Math.PI * 16, 0.9),
    glob(4, 31, 50, Math.PI * 16, 0.9),
    glob(5, 10, 40, Math.PI, 0.9),
    glob(6, 11, 40, Math.PI, 0.9),
  ];
  const lecaCandidates: LecaCandidateNiche[] = [
    leca(1, "A"),
    leca(2, "A"),
    leca(3, "B"),
    leca(4, "B"),
    leca(5, "B"),
    leca(6, "B"),
  ];

  let channels: Record<FieldChannelName, Float64Array> | undefined;
  if (withChannels) {
    const density = new Float64Array(RESOLUTION * RESOLUTION);
    for (let y = 0; y < RESOLUTION; y++) {
      for (let x = 0; x < RESOLUTION; x++) density[y * RESOLUTION + x] = x;
    }
    channels = {
      density,
      energy: new Float64Array(RESOLUTION * RESOLUTION),
      cohesion: new Float64Array(RESOLUTION * RESOLUTION),
      volatility: new Float64Array(RESOLUTION * RESOLUTION),
    };
  }

  const field = { resolution: RESOLUTION, globs, ...(channels ? { channels } : {}) };
  return { field, lecaCandidates, me: { memberGlobIds: [1, 2] } };
}

describe("computeDrive", () => {
  it("requires at least 2 members, same bar multicellular.ts uses for an organism", () => {
    const { field, lecaCandidates } = driveFixture(true);
    expect(() => computeDrive({ memberGlobIds: [1] }, field, lecaCandidates)).toThrow();
  });

  it("is deterministic", () => {
    const { field, lecaCandidates, me } = driveFixture(true);
    expect(computeDrive(me, field, lecaCandidates)).toEqual(computeDrive(me, field, lecaCandidates));
  });

  it("sustenance: exact x-gradient read at the organism's own members, for an A-core organism on an A-channel gradient", () => {
    const { field, lecaCandidates, me } = driveFixture(true);
    const drive = computeDrive(me, field, lecaCandidates);
    expect(drive.components.sustenance).toBeDefined();
    expect(drive.components.sustenance!.dx).toBeCloseTo(1, 6);
    expect(drive.components.sustenance!.dy).toBeCloseTo(0, 6);
  });

  it("sustenance is omitted, not zeroed, when the field carries no real channels", () => {
    const { field, lecaCandidates, me } = driveFixture(false);
    const drive = computeDrive(me, field, lecaCandidates);
    expect(drive.components.sustenance).toBeUndefined();
  });

  it("integrity: zero when both members are equally stable", () => {
    const { field, lecaCandidates } = driveFixture(true);
    // Reuse the fixture's globs but override "me"'s members to equal
    // stability, isolating this from the fixture's deliberate 0.9/0.3
    // split used by the differing-stability test below.
    const evenField = {
      ...field,
      globs: field.globs.map((g) => (g.id === 2 ? { ...g, stability: 0.9 } : g)),
    };
    const drive = computeDrive({ memberGlobIds: [1, 2] }, evenField, lecaCandidates);
    expect(drive.components.integrity.magnitude).toBeCloseTo(0, 10);
  });

  it("integrity: points from the least stable member toward the most stable one, magnitude equal to the organism's own restlessness (1 - avgStability)", () => {
    const { field, lecaCandidates, me } = driveFixture(true);
    const drive = computeDrive(me, field, lecaCandidates);
    // id1 (x=10, stability 0.9) is most stable; id2 (x=11, stability
    // 0.3) is least stable -- direction is -x (toward id1).
    expect(drive.components.integrity.dx).toBeLessThan(0);
    expect(drive.components.integrity.dy).toBeCloseTo(0, 6);
    expect(drive.components.integrity.magnitude).toBeCloseTo(1 - (0.9 + 0.3) / 2, 6);
  });

  it("social: repels from a much larger real encounter-range neighbor, attracts toward a same-size one", () => {
    const { field, lecaCandidates, me } = driveFixture(true);
    const drive = computeDrive(me, field, lecaCandidates);
    // "big" sits in the +x direction from "me" and is 16x larger ->
    // repulsion contributes a -x push, dominating the component since
    // its size ratio (16) dwarfs "peer"'s (1).
    expect(drive.components.social.dx).toBeLessThan(0);
    // "peer" sits in the -y direction from "me" and is the same size
    // -> attraction contributes a -y pull, the only -y influence here.
    expect(drive.components.social.dy).toBeLessThan(0);
  });

  it("net drive combines all three components", () => {
    const { field, lecaCandidates, me } = driveFixture(true);
    const drive = computeDrive(me, field, lecaCandidates);
    expect(drive.dx).toBeCloseTo(
      drive.components.sustenance!.dx + drive.components.integrity.dx + drive.components.social.dx,
      10,
    );
    expect(drive.dy).toBeCloseTo(
      drive.components.sustenance!.dy + drive.components.integrity.dy + drive.components.social.dy,
      10,
    );
    expect(drive.magnitude).toBeCloseTo(Math.hypot(drive.dx, drive.dy), 10);
  });

  it("real seed 235: matches values confirmed directly against a real OriginField before this test was written", () => {
    // seed 235 is an established fixture in this project (sapience.
    // test.ts): a real sexual-reproduction world with real channels,
    // exactly 2 organisms. Values below are copied from a direct run
    // (scripts/drives-demo-precise.ts, since deleted), not guessed --
    // same discipline sapience.test.ts's own real-seed fixtures use.
    const field = fieldFor(235);
    const lecaCandidates = findLecaCandidateNiches(field);
    const organisms = groupIntoOrganisms(field, lecaCandidates).filter((o) => o.memberGlobIds.length >= 2);
    expect(organisms.length).toBe(2);

    const drive0 = computeDrive(organisms[0]!, field, lecaCandidates);
    expect(drive0.components.sustenance).toBeDefined();
    expect(drive0.components.sustenance!.magnitude).toBeCloseTo(0.00042, 4);
    expect(drive0.components.integrity.magnitude).toBeCloseTo(0.09499, 4);
    expect(drive0.components.social.magnitude).toBeCloseTo(0.21978, 4);
    expect(drive0.magnitude).toBeCloseTo(0.16151, 4);

    const drive1 = computeDrive(organisms[1]!, field, lecaCandidates);
    // This organism's two members happen to have equal stability, so
    // integrity is exactly zero -- the same degenerate-but-valid case
    // this file's "equally stable" unit test covers above, now
    // confirmed to occur in a real generated world too.
    expect(drive1.components.integrity.magnitude).toBe(0);
    expect(drive1.components.social.magnitude).toBeCloseTo(4.55, 4);
    expect(drive1.magnitude).toBeCloseTo(4.54957, 4);

    for (const d of [drive0, drive1]) {
      expect(Number.isFinite(d.dx)).toBe(true);
      expect(Number.isFinite(d.dy)).toBe(true);
    }
  });

  describe("closenessScaledSocial", () => {
    it("is off by default -- real seed 235's regression values above are unaffected by passing no options at all", () => {
      const field = fieldFor(235);
      const lecaCandidates = findLecaCandidateNiches(field);
      const organisms = groupIntoOrganisms(field, lecaCandidates).filter((o) => o.memberGlobIds.length >= 2);
      const withNoOptions = computeDrive(organisms[0]!, field, lecaCandidates);
      const withExplicitFalse = computeDrive(organisms[0]!, field, lecaCandidates, { closenessScaledSocial: false });
      expect(withNoOptions).toEqual(withExplicitFalse);
    });

    it("changes social's magnitude relative to the default on a real organism pair (confirms the option actually does something, not just plumbing)", () => {
      const field = fieldFor(235);
      const lecaCandidates = findLecaCandidateNiches(field);
      const organisms = groupIntoOrganisms(field, lecaCandidates).filter((o) => o.memberGlobIds.length >= 2);
      const baseline = computeDrive(organisms[1]!, field, lecaCandidates);
      const scaled = computeDrive(organisms[1]!, field, lecaCandidates, { closenessScaledSocial: true });
      expect(scaled.components.social.magnitude).not.toBeCloseTo(baseline.components.social.magnitude, 6);
      expect(Number.isFinite(scaled.dx)).toBe(true);
      expect(Number.isFinite(scaled.dy)).toBe(true);
    });
  });
});

describe("computeDrive's light component", () => {
  const LIGHT_RESOLUTION = 100;

  function lightFixture(lightA: number | undefined, lightB: number | undefined, xA: number, xB: number) {
    const globs: IndividuatedGlob[] = [
      glob(1, xA, 50, 1, 0.9),
      glob(2, xB, 50, 1, 0.9),
    ];
    const lecaCandidates: LecaCandidateNiche[] = [
      { globId: 1, coreSystem: "A", shellSystem: "B", ...(lightA !== undefined ? { lightMetabolism: lightA } : {}) },
      { globId: 2, coreSystem: "B", shellSystem: "A", ...(lightB !== undefined ? { lightMetabolism: lightB } : {}) },
    ];
    const field = { resolution: LIGHT_RESOLUTION, globs };
    return { field, lecaCandidates, organism: { memberGlobIds: [1, 2] } };
  }

  function lightOptions(tick: number, distanceToStar = 10): LightOptions {
    return { resolution: LIGHT_RESOLUTION, rotationPeriodTicks: 100, tick, distanceToStar, referenceDistance: 10 };
  }

  it("absent entirely when no `light` option is passed, regardless of lightMetabolism data (zero behavior change by default)", () => {
    const { field, lecaCandidates, organism } = lightFixture(0.5, 0.5, 10, 11);
    const drive = computeDrive(organism, field, lecaCandidates);
    expect(drive.components.light).toBeUndefined();
  });

  it("absent when `light` is set but NEITHER member carries a lightMetabolism value (not a present-but-zero component)", () => {
    const { field, lecaCandidates, organism } = lightFixture(undefined, undefined, 10, 11);
    const drive = computeDrive(organism, field, lecaCandidates, { light: lightOptions(0) });
    expect(drive.components.light).toBeUndefined();
  });

  it("present when `light` is set and at least one member carries a lightMetabolism value", () => {
    const { field, lecaCandidates, organism } = lightFixture(0.5, undefined, 10, 11);
    const drive = computeDrive(organism, field, lecaCandidates, { light: lightOptions(0) });
    expect(drive.components.light).toBeDefined();
  });

  it("direction always has dy = 0 (insolationAt's own longitude-only model, y deliberately ignored)", () => {
    const { field, lecaCandidates, organism } = lightFixture(0.8, 0.8, 10, 11);
    const drive = computeDrive(organism, field, lecaCandidates, { light: lightOptions(0) });
    expect(drive.components.light!.dy).toBe(0);
  });

  it("a member with no lightMetabolism contributes nothing -- only the carrying member's gradient (size-weighted) shows up", () => {
    const { field, lecaCandidates, organism } = lightFixture(1, undefined, 10, 11);
    const soloField = { resolution: LIGHT_RESOLUTION, globs: [field.globs[0]!] };
    const soloLeca = [lecaCandidates[0]!];
    const soloOrganism = { memberGlobIds: [1] };
    // computeDrive requires >=2 members, so compare via the raw gradient
    // math instead: a lightMetabolism=1 solo contribution should equal
    // the full two-member result exactly, since the other member (no
    // lightMetabolism) is excluded from the weighted sum, not zeroed
    // into it.
    const twoMember = computeDrive(organism, field, lecaCandidates, { light: lightOptions(0) });
    const gradientAt10 = insolationGradientAt(10, lightOptions(0));
    expect(twoMember.components.light!.dx).toBeCloseTo(gradientAt10 * 1, 9);
    expect(soloField.globs.length).toBe(1); // sanity: fixture built as intended
    expect(soloLeca.length).toBe(1);
    expect(soloOrganism.memberGlobIds).toEqual([1]);
  });

  it("scales with lightMetabolism: a higher value produces a proportionally larger magnitude at the same position", () => {
    const low = lightFixture(0.1, undefined, 10, 11);
    const high = lightFixture(0.9, undefined, 10, 11);
    const driveLow = computeDrive(low.organism, low.field, low.lecaCandidates, { light: lightOptions(0) });
    const driveHigh = computeDrive(high.organism, high.field, high.lecaCandidates, { light: lightOptions(0) });
    expect(Math.abs(driveHigh.components.light!.dx)).toBeGreaterThan(Math.abs(driveLow.components.light!.dx));
  });

  it("is deterministic and pure", () => {
    const { field, lecaCandidates, organism } = lightFixture(0.6, 0.4, 10, 11);
    const a = computeDrive(organism, field, lecaCandidates, { light: lightOptions(3) });
    const b = computeDrive(organism, field, lecaCandidates, { light: lightOptions(3) });
    expect(a).toEqual(b);
  });

  it("tracks the sub-solar point as tick advances -- the gradient at a fixed position changes as the 'day' progresses", () => {
    const { field, lecaCandidates, organism } = lightFixture(0.7, undefined, 25, 26);
    const atDawn = computeDrive(organism, field, lecaCandidates, { light: lightOptions(0) });
    const atNoon = computeDrive(organism, field, lecaCandidates, { light: lightOptions(25) }); // subSolar == 25 here
    expect(atDawn.components.light!.dx).not.toBeCloseTo(atNoon.components.light!.dx, 6);
  });
});

/** Recomputes the same toroidal central-difference gradient
 * drives.ts's own (unexported) lightGradient uses, from the public
 * insolationAt API directly -- used only to cross-check computeLight's
 * output against the real formula, not to assume it. */
function insolationGradientAt(x: number, options: LightOptions): number {
  const resolution = options.resolution;
  const cx = Math.round(x) % resolution;
  const xm = (cx - 1 + resolution) % resolution;
  const xp = (cx + 1) % resolution;
  return (insolationAt(xp, 0, options) - insolationAt(xm, 0, options)) / 2;
}
