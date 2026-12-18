import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField } from "@ias/index";
import type { FieldChannelName, IndividuatedGlob, OriginField } from "@core/types";
import type { LecaCandidateNiche } from "./leca";
import { organismRadius, simulateEmergence } from "./emergence";

function flatField(globs: IndividuatedGlob[], resolution = 100): OriginField {
  const zero = (): Float64Array => new Float64Array(resolution * resolution);
  return {
    world: { rootSeed: 1 },
    resolution,
    channels: { density: zero(), energy: zero(), cohesion: zero(), volatility: zero() },
    globs,
  };
}

function glob(id: number, centroidX: number, centroidY: number, size: number, stability: number): IndividuatedGlob {
  return { id, centroidX, centroidY, size, dominantChannel: "density" as FieldChannelName, stability };
}

function leca(globId: number, coreSystem: "A" | "B"): LecaCandidateNiche {
  return { globId, coreSystem, shellSystem: coreSystem === "A" ? "B" : "A" };
}

// Attached separately below since these fixtures need their own
// lecaCandidates list alongside the field -- generateOriginField's own
// real worlds compute this fresh; here it's handed in directly.
function fieldWithLeca(globs: IndividuatedGlob[], lecaCandidates: LecaCandidateNiche[], resolution = 100) {
  return { field: flatField(globs, resolution), lecaCandidates };
}

// Real-world fixture convention this project's other survey/test files
// (sapience.test.ts, drives.test.ts) already established.
function realFieldFor(seed: number, options: { keepLive?: boolean } = {}) {
  return generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution: 70,
    mutualCoupling: true,
    interferenceKind: "kill",
    originZones: { count: 2, margin: 5 },
    ...(options.keepLive ? { keepLive: true } : {}),
  });
}

describe("simulateEmergence", () => {
  it("is deterministic", () => {
    const { field, lecaCandidates } = fieldWithLeca(
      [glob(1, 10, 50, Math.PI, 0.9), glob(2, 11, 50, Math.PI, 0.9)],
      [leca(1, "A"), leca(2, "A")],
    );
    expect(simulateEmergence(field, { lecaCandidates, tickCap: 3 })).toEqual(
      simulateEmergence(field, { lecaCandidates, tickCap: 3 }),
    );
  });

  it("a lone organism with no one else around moves but never reproduces", () => {
    const { field, lecaCandidates } = fieldWithLeca(
      [glob(1, 10, 50, Math.PI, 0.9), glob(2, 12, 50, Math.PI, 0.3)],
      [leca(1, "A"), leca(2, "A")],
    );
    const result = simulateEmergence(field, { lecaCandidates, tickCap: 3 });
    expect(result.ticksRun).toBe(3);
    expect(result.totalReproductions).toBe(0);
    expect(result.startingOrganismCount).toBe(1);
    expect(result.finalOrganismCount).toBe(1);
    expect(result.history).toHaveLength(3);
  });

  it("a field with no multicellular organism at all runs zero ticks", () => {
    const { field, lecaCandidates } = fieldWithLeca([glob(1, 10, 50, Math.PI, 0.9)], [leca(1, "A")]);
    const result = simulateEmergence(field, { lecaCandidates, tickCap: 10 });
    expect(result.ticksRun).toBe(0);
    expect(result.startingOrganismCount).toBe(0);
    expect(result.finalOrganismCount).toBe(0);
    expect(result.totalReproductions).toBe(0);
    expect(result.history).toHaveLength(1);
  });

  it("two same-size organisms already in real encounter range reproduce on the first tick, driven purely by social attraction (flat channels, equal stability zero out the other two components)", () => {
    const { field, lecaCandidates } = fieldWithLeca(
      [
        glob(1, 10, 50, Math.PI, 0.9),
        glob(2, 11, 50, Math.PI, 0.9),
        glob(3, 10, 40, Math.PI, 0.9),
        glob(4, 11, 40, Math.PI, 0.9),
      ],
      [leca(1, "A"), leca(2, "A"), leca(3, "A"), leca(4, "A")],
    );
    const result = simulateEmergence(field, { lecaCandidates, tickCap: 1 });
    expect(result.startingOrganismCount).toBe(2);
    expect(result.totalReproductions).toBeGreaterThan(0);
    // After exactly one tick, the new offspring has joined one of the
    // two organisms without yet collapsing them into a single one --
    // confirmed by direct inspection before writing this assertion,
    // not assumed from offset-past-winner's own "more likely, not
    // guaranteed to stay separate" framing (reproduction.ts).
    expect(result.history[0]!.organismCount).toBe(2);
    // Flat channels -> sustenance ~0 everywhere; equal stability within
    // each organism -> integrity exactly 0. Social is the only thing
    // that can have moved anything.
    expect(result.dominantDriveCounts.social).toBeGreaterThan(0);
    expect(result.dominantDriveCounts.sustenance).toBe(0);
    expect(result.dominantDriveCounts.integrity).toBe(0);
  });

  it("left running longer, two symmetric mutually-attracting organisms with nothing to oppose the pull eventually merge into one -- an honest consequence of this fixture's symmetry, not a bug", () => {
    const { field, lecaCandidates } = fieldWithLeca(
      [
        glob(1, 10, 50, Math.PI, 0.9),
        glob(2, 11, 50, Math.PI, 0.9),
        glob(3, 10, 40, Math.PI, 0.9),
        glob(4, 11, 40, Math.PI, 0.9),
      ],
      [leca(1, "A"), leca(2, "A"), leca(3, "A"), leca(4, "A")],
    );
    const result = simulateEmergence(field, { lecaCandidates, tickCap: 5 });
    expect(result.totalReproductions).toBeGreaterThan(0);
    expect(result.finalOrganismCount).toBe(1);
  });

  it("organismRadius: matches the same sqrt(totalSize / pi) formula findSexualReproductionCandidates/produceOffspring already use, at the organism level", () => {
    const globById = new Map<number, IndividuatedGlob>([
      [1, glob(1, 0, 0, Math.PI, 0.9)],
      [2, glob(2, 0, 0, Math.PI * 3, 0.9)],
    ]);
    // Two members, total size 4*pi -> radius sqrt(4) = 2.
    expect(organismRadius({ memberGlobIds: [1, 2] }, globById)).toBeCloseTo(2, 10);
  });

  it("massInertia changes only movement speed, never computeDrive's own direction/magnitude", () => {
    // Two organisms far enough apart to never be a real encounter-
    // range candidate for each other (so reproduction/social
    // interaction can't confound this), each driven only by its own
    // differing-stability integrity component. massInertia must not
    // change what computeDrive itself returns -- only how far that
    // direction actually moves something -- confirmed directly via
    // recordDrives rather than assumed from reading the code.
    const { field, lecaCandidates } = fieldWithLeca(
      [
        glob(1, 10, 250, Math.PI, 0.9),
        glob(2, 11, 250, Math.PI, 0.3),
        glob(3, 400, 250, Math.PI * 256, 0.9),
        glob(4, 401, 250, Math.PI * 256, 0.3),
      ],
      [leca(1, "A"), leca(2, "A"), leca(3, "A"), leca(4, "A")],
      500,
    );
    const withInertia = simulateEmergence(field, { lecaCandidates, tickCap: 1, recordDrives: true, massInertia: true });
    const withoutInertia = simulateEmergence(field, { lecaCandidates, tickCap: 1, recordDrives: true, massInertia: false });
    expect(withInertia.history[0]!.organismDrives).toEqual(withoutInertia.history[0]!.organismDrives);
  });

  it("recordDrives: captures a real per-organism drive breakdown per tick when requested, and omits it by default", () => {
    const { field, lecaCandidates } = fieldWithLeca(
      [
        glob(1, 10, 50, Math.PI, 0.9),
        glob(2, 11, 50, Math.PI, 0.9),
        glob(3, 10, 40, Math.PI, 0.9),
        glob(4, 11, 40, Math.PI, 0.9),
      ],
      [leca(1, "A"), leca(2, "A"), leca(3, "A"), leca(4, "A")],
    );
    const withDrives = simulateEmergence(field, { lecaCandidates, tickCap: 1, recordDrives: true });
    expect(withDrives.history[0]!.organismDrives).toBeDefined();
    expect(withDrives.history[0]!.organismDrives).toHaveLength(2);
    expect(withDrives.history[0]!.organismDrives![0]!.drive.magnitude).toBeGreaterThan(0);

    const withoutDrives = simulateEmergence(field, { lecaCandidates, tickCap: 1 });
    expect(withoutDrives.history[0]!.organismDrives).toBeUndefined();
  });

  it("real seed 235: runs without throwing and produces internally consistent counts", () => {
    const field = realFieldFor(235);
    const result = simulateEmergence(field, { tickCap: 10 });
    expect(result.ticksRun).toBeGreaterThanOrEqual(0);
    expect(result.ticksRun).toBeLessThanOrEqual(10);
    expect(result.history.length).toBe(result.ticksRun === 10 ? 10 : result.ticksRun + 1);
    expect(result.finalOrganismCount).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(result.totalReproductions)).toBe(true);
    const totalDominant =
      result.dominantDriveCounts.sustenance + result.dominantDriveCounts.integrity + result.dominantDriveCounts.social;
    expect(totalDominant).toBeGreaterThanOrEqual(0);
  });

  describe("liveField", () => {
    it("is deterministic: two independently-generated keepLive fields for the same seed produce identical trajectories", () => {
      const fieldA = realFieldFor(235, { keepLive: true });
      const fieldB = realFieldFor(235, { keepLive: true });
      const resultA = simulateEmergence(fieldA, { tickCap: 10, liveField: fieldA.live! });
      const resultB = simulateEmergence(fieldB, { tickCap: 10, liveField: fieldB.live! });
      expect(resultA).toEqual(resultB);
    });

    it("produces a numerically different sustenance component than the frozen default, same organism, same tick", () => {
      // NOT a claim that this changes the coarse organism-count
      // trajectory within a handful of ticks -- an earlier survey found
      // sustenance is almost never the dominant drive component next to
      // integrity/social (see ARCHITECTURE.md's "Organism drives"
      // entry), so a tiny, real difference here can easily fail to flip
      // which tick two organisms cross a proximity threshold. What's
      // checked here is the actual, targeted claim: with recordDrives on,
      // the sustenance component computed at tick 0 for the same
      // organism differs between a live and a frozen field. (Confirmed
      // directly via scripts/live-field-debug.ts before writing this.)
      const field = realFieldFor(601, { keepLive: true });
      const withLive = simulateEmergence(field, { tickCap: 1, liveField: field.live!, recordDrives: true });

      const frozen = realFieldFor(601);
      const withoutLive = simulateEmergence(frozen, { tickCap: 1, recordDrives: true });

      const liveSustenance = withLive.history[0]!.organismDrives!.map((o) => o.drive.components.sustenance);
      const frozenSustenance = withoutLive.history[0]!.organismDrives!.map((o) => o.drive.components.sustenance);
      expect(liveSustenance).not.toEqual(frozenSustenance);
    });

    it("recordDrives shows sustenance computed against a channel grid that is actually moving, not the same frozen values tick after tick", () => {
      // A direct, numeric check rather than only an indirect behavioral
      // one: capture sustenance's own channel-gradient inputs across a
      // few ticks for the same organism and confirm the live field's
      // raw values underneath it changed, not just that *something*
      // downstream differed.
      const field = realFieldFor(1731, { keepLive: true });
      expect(field.live).toBeDefined();
      const before = Array.from(field.live!.channels.energy);
      simulateEmergence(field, { tickCap: 5, liveField: field.live!, recordDrives: true });
      const after = Array.from(field.live!.channels.energy);
      expect(after).not.toEqual(before);
    });
  });

  describe("closenessScaledSocial", () => {
    it("is off by default -- real seed 235's trajectory is unaffected by passing no options at all", () => {
      const withNoOptions = simulateEmergence(realFieldFor(235), { tickCap: 10 });
      const withExplicitFalse = simulateEmergence(realFieldFor(235), { tickCap: 10, closenessScaledSocial: false });
      expect(withNoOptions).toEqual(withExplicitFalse);
    });

    // Documented, NOT endorsed, honest negative result (see
    // ARCHITECTURE.md's "Structural fix attempt #1" entry): this does
    // not create stable multi-organism persistence. On real seed 887 it
    // produces a degenerate fixed point instead -- one organism's exact
    // membership freezes completely while the other accretes exactly
    // one new member every tick, forever, rather than the two either
    // merging or genuinely separating. This test exists so a future
    // change to the force law doesn't silently "fix" or alter this
    // without it being noticed -- it is not an assertion that this
    // characteristic is good.
    it("on real seed 887, produces a known degenerate fixed point (frozen partner + unbounded accretion), not genuine persistence", () => {
      const field = realFieldFor(887);
      const result = simulateEmergence(field, { tickCap: 30, closenessScaledSocial: true, recordDrives: true });

      expect(result.finalOrganismCount).toBe(2);
      expect(result.totalReproductions).toBe(30); // fires every single tick

      const membersAt = (tick: number): number[][] =>
        result.history[tick]!.organismDrives!.map((o) => [...o.memberGlobIds].sort((a, b) => a - b));

      const early = membersAt(10);
      const late = membersAt(29);
      const frozenEarly = early.find((m) => m.length === 2)!;
      const frozenLate = late.find((m) => m.length === 2)!;
      expect(frozenLate).toEqual(frozenEarly); // the "loser" organism never changes at all

      const growingEarly = early.find((m) => m.length !== 2)!.length;
      const growingLate = late.find((m) => m.length !== 2)!.length;
      expect(growingLate).toBeGreaterThan(growingEarly); // the other keeps accreting, unbounded
    });
  });

  describe("aggregateReach", () => {
    it("is off by default -- real seed 235's trajectory is unaffected by passing no options at all", () => {
      const withNoOptions = simulateEmergence(realFieldFor(235), { tickCap: 10 });
      const withExplicitFalse = simulateEmergence(realFieldFor(235), { tickCap: 10, aggregateReach: false });
      expect(withNoOptions).toEqual(withExplicitFalse);
    });

    // Same honest-negative-result discipline as closenessScaledSocial
    // above (see ARCHITECTURE.md's "Structural fix attempt #2" entry):
    // real seed 3005 reproduces the exact same degenerate fixed point
    // -- one organism's membership frozen completely while the other
    // accretes one member per tick, forever. Not an endorsement.
    it("on real seed 3005, produces the same known degenerate fixed point as closenessScaledSocial", () => {
      const field = realFieldFor(3005);
      const result = simulateEmergence(field, { tickCap: 30, aggregateReach: true, recordDrives: true });

      expect(result.finalOrganismCount).toBe(2);
      expect(result.totalReproductions).toBe(30); // fires every single tick

      const membersAt = (tick: number): number[][] =>
        result.history[tick]!.organismDrives!.map((o) => [...o.memberGlobIds].sort((a, b) => a - b));

      const early = membersAt(5);
      const late = membersAt(29);
      const frozenEarly = early.reduce((a, b) => (a.length <= b.length ? a : b));
      const frozenLate = late.reduce((a, b) => (a.length <= b.length ? a : b));
      expect(frozenLate).toEqual(frozenEarly); // the smaller organism never changes at all

      const growingEarly = early.reduce((a, b) => (a.length >= b.length ? a : b)).length;
      const growingLate = late.reduce((a, b) => (a.length >= b.length ? a : b)).length;
      expect(growingLate).toBeGreaterThan(growingEarly); // the other keeps accreting, unbounded
    });
  });

  describe("crowdingDeath", () => {
    it("is off by default -- real seed 235's trajectory is unaffected by passing no options at all", () => {
      const withNoOptions = simulateEmergence(realFieldFor(235), { tickCap: 10 });
      const withExplicitFalse = simulateEmergence(realFieldFor(235), { tickCap: 10, crowdingDeath: false });
      expect(withNoOptions).toEqual(withExplicitFalse);
    });

    // Literal Conway (min=2) was tried first and is NOT the default here:
    // empirically it wipes every organism on every real seed tried within
    // 1-2 ticks, because a normal fresh 2-member organism's members each
    // have exactly 1 same-organism neighbor -- "underpopulation" under
    // literal GoL, but this system's normal minimal unit. See
    // ARCHITECTURE.md's "Game of Life" entry for the full derivation.
    it("literal Conway thresholds (min=2) collapse every organism to zero within a couple of ticks", () => {
      for (const seed of [235, 887, 3005]) {
        const result = simulateEmergence(realFieldFor(seed), {
          tickCap: 5,
          crowdingDeath: true,
          crowdingDeathMin: 2,
          crowdingDeathMax: 3,
        });
        expect(result.finalOrganismCount).toBe(0);
        expect(result.totalDeaths).toBeGreaterThan(0);
      }
    });

    // The default window (min=0, max=3 -- see crowdingDeath's own doc
    // comment for why min isn't literal GoL's 2) on real seed 10565
    // produces genuine homeostasis: reproduction grows a third organism
    // to 3-4 members, crowding death prunes it back to the same
    // 2-organism steady state, and the cycle repeats -- a materially
    // different shape from both closenessScaledSocial's and
    // aggregateReach's degenerate frozen-partner/unbounded-growth fixed
    // point above. Confirmed by direct tick-by-tick inspection before
    // being encoded here (see ARCHITECTURE.md's "Game of Life" entry).
    it("on real seed 10565, produces a genuine bounded oscillation, not collapse or unbounded growth", () => {
      const field = realFieldFor(10565);
      const result = simulateEmergence(field, { tickCap: 715, crowdingDeath: true, recordDrives: true });

      expect(result.finalOrganismCount).toBeGreaterThan(1); // does not collapse to 1
      expect(result.totalDeaths).toBeGreaterThan(0); // crowding death actually fired

      const sizesAt = (tick: number): number[] =>
        result.history[tick]!.organismDrives!.map((o) => o.memberGlobIds.length).sort((a, b) => a - b);

      // The steady 2-organism state (sizes 2 and 3) recurs repeatedly --
      // it's a cycle, not a one-off coincidence.
      const steadyTicks = [700, 701, 705, 706, 710, 711];
      for (const t of steadyTicks) {
        expect(sizesAt(t)).toEqual([2, 3]);
      }
      // Between those steady points, a third organism is born and grows
      // before being pruned back -- genuine churn, not a frozen pair.
      expect(sizesAt(703).length).toBe(3);
      expect(sizesAt(704).length).toBe(3);
    });

    // Crowding death's new failure mode, honestly reported: unlike
    // either prior structural-fix attempt, it can overshoot and kill an
    // entire organism faster than reproduction replenishes it, driving
    // the population to total extinction (0 organisms) rather than
    // collapsing to exactly 1. Real seed 9890, full default window.
    it("can also drive a real seed to total extinction (0 organisms), a failure mode neither prior fix had", () => {
      const result = simulateEmergence(realFieldFor(9890), { tickCap: 800, crowdingDeath: true });
      expect(result.finalOrganismCount).toBe(0);
      expect(result.totalDeaths).toBeGreaterThan(result.totalReproductions);
    });
  });

  describe("genetics + mutationEvents", () => {
    it("mutationEvents is always present and empty when genetics is off", () => {
      const result = simulateEmergence(realFieldFor(887), { tickCap: 30, crowdingDeath: true });
      expect(result.mutationEvents).toEqual([]);
    });

    it("blend mode never populates mutationEvents -- a discrete mutation EVENT isn't well-defined there", () => {
      const result = simulateEmergence(realFieldFor(887), {
        tickCap: 30,
        crowdingDeath: true,
        genetics: { rng: createRng(1), inheritance: "blend" },
      });
      expect(result.mutationEvents).toEqual([]);
    });

    it("discrete mode records real mutation events, each tied to the tick and the actual new glob id", () => {
      const result = simulateEmergence(realFieldFor(887), {
        tickCap: 200,
        crowdingDeath: true,
        genetics: { rng: createRng(99), inheritance: "discrete" },
      });
      expect(result.mutationEvents.length).toBeGreaterThan(0);
      for (const ev of result.mutationEvents) {
        expect(ev.tick).toBeGreaterThanOrEqual(0);
        expect(ev.tick).toBeLessThan(result.ticksRun);
        expect(ev.mutatedTraits.length).toBeGreaterThan(0);
        for (const trait of ev.mutatedTraits) {
          expect(["size", "stability", "coreSystem"]).toContain(trait);
        }
      }
    });

    it("with mutationRate: 0, zero mutation events fire across hundreds of real reproductions", () => {
      const result = simulateEmergence(realFieldFor(887), {
        tickCap: 400,
        crowdingDeath: true,
        genetics: { rng: createRng(99), inheritance: "discrete", mutationRate: 0 },
      });
      expect(result.totalReproductions).toBeGreaterThan(50); // a real, non-trivial sample
      expect(result.mutationEvents).toEqual([]);
    });

    it("is deterministic -- same root rng seed, same mutation events, every time", () => {
      const a = simulateEmergence(realFieldFor(887), {
        tickCap: 200,
        crowdingDeath: true,
        genetics: { rng: createRng(99), inheritance: "discrete" },
      });
      const b = simulateEmergence(realFieldFor(887), {
        tickCap: 200,
        crowdingDeath: true,
        genetics: { rng: createRng(99), inheritance: "discrete" },
      });
      expect(a.mutationEvents).toEqual(b.mutationEvents);
    });
  });

  describe("allowMultipleReproductionsPerTick", () => {
    it("is off by default -- real seed 235's trajectory is unaffected by passing no options at all", () => {
      const withNoOptions = simulateEmergence(realFieldFor(235), { tickCap: 30, crowdingDeath: true });
      const withExplicitFalse = simulateEmergence(realFieldFor(235), { tickCap: 30, crowdingDeath: true, allowMultipleReproductionsPerTick: false });
      expect(withNoOptions).toEqual(withExplicitFalse);
    });

    it("with genetics on, the single-reproduction path's RNG labeling is unchanged by this feature existing at all", () => {
      // Guards against the exact regression caught while building this:
      // the new per-event RNG label scheme must only be reachable via
      // allowMultipleReproductionsPerTick -- the old `tick-${tick}`
      // label for the single-reproduction-per-tick path must produce
      // byte-identical genetics results to before this option existed.
      const a = simulateEmergence(realFieldFor(887), {
        tickCap: 100,
        crowdingDeath: true,
        genetics: { rng: createRng(99), inheritance: "discrete" },
      });
      const b = simulateEmergence(realFieldFor(887), {
        tickCap: 100,
        crowdingDeath: true,
        genetics: { rng: createRng(99), inheritance: "discrete" },
        allowMultipleReproductionsPerTick: false,
      });
      expect(a).toEqual(b);
    });

    it("on, produces substantially more reproductions than the single-pick default when multiple candidates genuinely coexist", () => {
      const single = simulateEmergence(realFieldFor(10565), {
        tickCap: 200,
        crowdingDeath: true,
        genetics: { rng: createRng(99), inheritance: "discrete" },
      });
      const multi = simulateEmergence(realFieldFor(10565), {
        tickCap: 200,
        crowdingDeath: true,
        genetics: { rng: createRng(99), inheritance: "discrete" },
        allowMultipleReproductionsPerTick: true,
      });
      expect(multi.totalReproductions).toBeGreaterThan(single.totalReproductions);
    });

    it("never lets the same organism reproduce twice in one tick -- the nearer candidate wins, the farther one is skipped that tick", () => {
      // Three organisms in a line: A--B--C. A-B and B-C are both real
      // encounter candidates (distances 8 and 7); A-C is not (17+,
      // outside encounter range). B-C is nearer, so it must fire; A-B
      // must NOT also fire in the same tick, since that would reuse B.
      const { field, lecaCandidates } = fieldWithLeca(
        [
          glob(1, 10, 50, Math.PI, 0.9), glob(2, 11, 50, Math.PI, 0.9), // organism A
          glob(3, 19, 50, Math.PI, 0.9), glob(4, 20, 50, Math.PI, 0.9), // organism B
          glob(5, 27, 50, Math.PI, 0.9), glob(6, 28, 50, Math.PI, 0.9), // organism C
        ],
        [leca(1, "A"), leca(2, "A"), leca(3, "A"), leca(4, "A"), leca(5, "A"), leca(6, "A")],
      );
      const result = simulateEmergence(field, { lecaCandidates, tickCap: 1, allowMultipleReproductionsPerTick: true });
      expect(result.totalReproductions).toBe(1);
    });
  });
});

describe("physicsMode", () => {
  it("is off by default -- real seed 235's trajectory is unaffected by passing no options at all", () => {
    const withNoOptions = simulateEmergence(realFieldFor(235), { tickCap: 10 });
    const withExplicitFalse = simulateEmergence(realFieldFor(235), { tickCap: 10, physicsMode: false });
    expect(withNoOptions).toEqual(withExplicitFalse);
  });

  it("is deterministic on a real seed", () => {
    const a = simulateEmergence(realFieldFor(887), { tickCap: 30, physicsMode: true, crowdingDeath: true });
    const b = simulateEmergence(realFieldFor(887), { tickCap: 30, physicsMode: true, crowdingDeath: true });
    expect(a).toEqual(b);
  });

  // Three globs placed mutually within real encounter range (radius ~1
  // each -> encounter ~6), but not yet overlapping -- a real triangle,
  // the configuration findMutualTriangle requires for promotion.
  function triangleFixture() {
    return fieldWithLeca(
      [
        glob(1, 34, 35, Math.PI, 0.9),
        glob(2, 38, 35, Math.PI, 0.9),
        glob(3, 36, 38, Math.PI, 0.9),
      ],
      [leca(1, "A"), leca(2, "A"), leca(3, "A")],
    );
  }

  it("promotes a real mutual triangle to physics-governed movement, producing a different trajectory than the discrete rules would", () => {
    const { field, lecaCandidates } = triangleFixture();
    const withPhysics = simulateEmergence(field, { lecaCandidates, tickCap: 10, physicsMode: true, recordGlobSnapshots: true });
    const withoutPhysics = simulateEmergence(field, { lecaCandidates, tickCap: 10, recordGlobSnapshots: true });
    const posPhysics = withPhysics.history[9]!.globSnapshot!.map((g) => [g.centroidX, g.centroidY]);
    const posDiscrete = withoutPhysics.history[9]!.globSnapshot!.map((g) => [g.centroidX, g.centroidY]);
    expect(posPhysics).not.toEqual(posDiscrete);
  });

  it("a promoted organism is excluded from dominantDriveCounts -- its movement is no longer drive-governed at all", () => {
    const { field, lecaCandidates } = triangleFixture();
    const result = simulateEmergence(field, { lecaCandidates, tickCap: 10, physicsMode: true });
    expect(result.dominantDriveCounts.sustenance + result.dominantDriveCounts.integrity + result.dominantDriveCounts.social).toBe(0);
  });

  it("promotion is sticky: once promoted, a glob is never returned to drive-governed movement even if its own trajectory separates it from the others", () => {
    const { field, lecaCandidates } = triangleFixture();
    const result = simulateEmergence(field, {
      lecaCandidates,
      tickCap: 60,
      physicsMode: true,
      physicsOptions: { damping: 1.0 },
    });
    // With damping=1 (fully conservative), nothing in this run can ever
    // generate a drive-governed movement event once all three globs are
    // promoted on tick 0 (they start already mutually adjacent) -- so
    // dominantDriveCounts must stay exactly zero for the WHOLE run, not
    // just the first tick, confirming no silent fallback to discrete
    // rules ever occurs later in the trajectory.
    expect(result.dominantDriveCounts.sustenance + result.dominantDriveCounts.integrity + result.dominantDriveCounts.social).toBe(0);
  });

  it("a physics rupture (sustained overlap) removes a glob and is counted in totalDeaths", () => {
    // Three heavily overlapping globs (radius ~1 each, nearly coincident).
    // Uses deliberately non-default tuning (low damping so they stay
    // pinned together instead of bouncing apart after one contact, and a
    // low ruptureThreshold) to make rupture happen quickly and reliably
    // -- this tests the WIRING (does a rupture actually remove a glob and
    // get counted), not the uncalibrated default constants themselves.
    const { field, lecaCandidates } = fieldWithLeca(
      [
        glob(1, 35, 35, Math.PI, 0.9),
        glob(2, 35.2, 35, Math.PI, 0.9),
        glob(3, 35, 35.2, Math.PI, 0.9),
      ],
      [leca(1, "A"), leca(2, "A"), leca(3, "A")],
    );
    const result = simulateEmergence(field, {
      lecaCandidates,
      tickCap: 30,
      physicsMode: true,
      physicsOptions: { damping: 0.3, ruptureThreshold: 5 },
    });
    expect(result.totalDeaths).toBeGreaterThan(0);
  });

  it("an offspring born to an already-promoted parent is itself physics-governed (excluded from drive counts) from the tick it's born", () => {
    // Organism A is a real triangle (promoted); organism B is an
    // ordinary pair (stays discrete) placed the same proven distance
    // away as the existing "two same-size organisms... reproduce on the
    // first tick" fixture above, so a real cross-organism reproduction
    // candidate exists between them.
    const fixtureGlobs = [
      glob(1, 10, 50, Math.PI, 0.9),
      glob(2, 11, 50, Math.PI, 0.9),
      glob(3, 10.5, 51, Math.PI, 0.9),
      glob(4, 10, 40, Math.PI, 0.9),
      glob(5, 11, 40, Math.PI, 0.9),
    ];
    const fixtureLeca = [leca(1, "A"), leca(2, "A"), leca(3, "A"), leca(4, "A"), leca(5, "A")];
    const { field, lecaCandidates } = fieldWithLeca(fixtureGlobs, fixtureLeca);
    const result = simulateEmergence(field, {
      lecaCandidates,
      tickCap: 10,
      physicsMode: true,
      allowMultipleReproductionsPerTick: true,
      recordDrives: true,
    });
    expect(result.totalReproductions).toBeGreaterThan(0);

    // Direct, mechanism-level check (not an aggregate-count inference):
    // across every tick's recorded drive snapshot, no organism that is
    // drive-governed should ever include glob id 1, 2, or 3 (A's
    // original promoted members) or any id >= 6 (every possible
    // offspring id, since the fixture's highest starting id is 5) --
    // only organism B's own ids (4, 5) may appear.
    const everDriveGovernedId = new Set<number>();
    for (const snapshot of result.history) {
      for (const organism of snapshot.organismDrives ?? []) {
        for (const id of organism.memberGlobIds) everDriveGovernedId.add(id);
      }
    }
    expect(everDriveGovernedId).toEqual(new Set([4, 5]));
  });

  it("stage 3: compatibilityGate withholds physics cohesion between a mismatched-allele pair, even though both are promoted", () => {
    // Same real mutual-triangle geometry as triangleFixture() above (all
    // three pairwise distances within encounter range, none overlapping),
    // but glob 2's compatibilityAllele deliberately mismatches glob 1's.
    // compatibilityGate must NOT block promotion itself (promotion only
    // ever looks at physical adjacency, never alleles) -- it should only
    // suppress the 1<->2 cohesion term once both are physics-governed.
    const fixtureGlobs = [glob(1, 34, 35, Math.PI, 0.9), glob(2, 38, 35, Math.PI, 0.9), glob(3, 36, 38, Math.PI, 0.9)];
    const fixtureLeca: LecaCandidateNiche[] = [
      { ...leca(1, "A"), compatibilityAllele: 1 },
      { ...leca(2, "A"), compatibilityAllele: 2 }, // mismatches glob 1
      { ...leca(3, "A"), compatibilityAllele: 1 },
    ];
    const gap = (lecaCandidates: LecaCandidateNiche[], compatibilityGate: boolean) => {
      const { field } = fieldWithLeca(fixtureGlobs, lecaCandidates);
      const result = simulateEmergence(field, { lecaCandidates, tickCap: 1, physicsMode: true, compatibilityGate, recordGlobSnapshots: true });
      const snap = result.history[0]!.globSnapshot!;
      const g1 = snap.find((g) => g.id === 1)!;
      const g2 = snap.find((g) => g.id === 2)!;
      return Math.hypot(g1.centroidX - g2.centroidX, g1.centroidY - g2.centroidY);
    };
    const gapWithGate = gap(fixtureLeca, true);
    const gapWithoutGate = gap(fixtureLeca, false);
    // Without the gate, 1 and 2 cohere directly with each other (on top of
    // each coherring with 3) and close distance faster than with the gate,
    // where 1 and 2 only feel the pull each has toward 3 individually.
    expect(gapWithGate).toBeGreaterThan(gapWithoutGate);
  });

  describe("light option", () => {
    const LIGHT_RESOLUTION = 100;
    const lightOptions = { resolution: LIGHT_RESOLUTION, rotationPeriodTicks: 100, tick: 0, distanceToStar: 10, referenceDistance: 10 };

    function fixtureWithLight(lightValue: number | undefined) {
      return fieldWithLeca(
        [
          glob(1, 10, 50, Math.PI, 0.9),
          glob(2, 11, 50, Math.PI, 0.9),
          glob(3, 10, 40, Math.PI, 0.9),
          glob(4, 11, 40, Math.PI, 0.9),
        ],
        [
          { ...leca(1, "A"), ...(lightValue !== undefined ? { lightMetabolism: lightValue } : {}) },
          leca(2, "A"),
          leca(3, "A"),
          leca(4, "A"),
        ],
        LIGHT_RESOLUTION,
      );
    }

    it("absent by default: omitting the option leaves organismDrives and dominantDriveCounts.light exactly as before this mechanism existed", () => {
      const { field, lecaCandidates } = fixtureWithLight(0.8);
      const result = simulateEmergence(field, { lecaCandidates, tickCap: 1, recordDrives: true });
      for (const od of result.history[0]!.organismDrives!) {
        expect(od.drive.components.light).toBeUndefined();
      }
      expect(result.dominantDriveCounts.light).toBe(0);
    });

    it("set, but no lecaCandidate carries lightMetabolism: still absent -- a real no-op, not a present-but-zero component", () => {
      const { field, lecaCandidates } = fixtureWithLight(undefined);
      const result = simulateEmergence(field, { lecaCandidates, tickCap: 1, recordDrives: true, light: lightOptions });
      for (const od of result.history[0]!.organismDrives!) {
        expect(od.drive.components.light).toBeUndefined();
      }
    });

    it("set, with lightMetabolism data on at least one member: a real, present light component shows up in the recorded drive", () => {
      const { field, lecaCandidates } = fixtureWithLight(0.8);
      const result = simulateEmergence(field, { lecaCandidates, tickCap: 1, recordDrives: true, light: lightOptions });
      const organismWithLight = result.history[0]!.organismDrives!.find((od) => od.drive.components.light !== undefined);
      expect(organismWithLight).toBeDefined();
      expect(organismWithLight!.drive.components.light!.magnitude).toBeGreaterThan(0);
    });

    it("is deterministic: two independent runs with the same seed/options produce identical history", () => {
      const { field, lecaCandidates } = fixtureWithLight(0.8);
      const a = simulateEmergence(field, { lecaCandidates, tickCap: 3, recordDrives: true, light: lightOptions });
      const b = simulateEmergence(field, { lecaCandidates, tickCap: 3, recordDrives: true, light: lightOptions });
      expect(a).toEqual(b);
    });

    it("the caller's `tick` field is ignored -- the day/night cycle actually advances with the real loop tick, not frozen at whatever was passed in", () => {
      // rotationPeriodTicks 4 on a 100-wide field: subSolarLongitude
      // advances 25 units per tick, a large enough swing that a frozen
      // vs. advancing tick produces a clearly different light gradient
      // at the same fixed position within just 3 ticks.
      const fastRotation = { ...lightOptions, rotationPeriodTicks: 4, tick: 0 };
      const { field, lecaCandidates } = fixtureWithLight(0.8);
      const result = simulateEmergence(field, { lecaCandidates, tickCap: 3, recordDrives: true, light: fastRotation });
      const lightAt = (tickIndex: number) =>
        result.history[tickIndex]!.organismDrives!.find((od) => od.drive.components.light !== undefined)!.drive.components.light!.dx;
      // If `tick` were frozen at the caller's 0 for every iteration,
      // every tick's light component would be identical (same gradient,
      // same position -- nothing else in this fixture moves the
      // organism enough to change it). It is not identical, confirming
      // the loop's own tick is what's actually driving it.
      expect(lightAt(0)).not.toBeCloseTo(lightAt(2), 6);
    });
  });
});
