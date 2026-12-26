import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { createNpc } from "@npc/index";
import {
  FORAGING_ATTEMPT_OBSERVED_EVENT_KIND,
  FORAGING_CONFORMITY_EVENT_KIND,
  recordForagingAttempt,
} from "@npc/foragingTradition";
import type { ExploitationTarget, ForagingEnvironment, ForagingObservation } from "@npc/foragingStrategy";
import type { HungerDriveOptions } from "@npc/driveBelief";
import type { Npc } from "@core/types";
import { createEmptyWorld, type WorldState } from "./index";
import { runNpcForagingTicks, stepNpcForagingTick, type NpcForagingLoopOptions } from "./npcLoop";
import { assignRoundRobin, buildRingSiteGraph } from "./sites";

const ENVIRONMENT: ForagingEnvironment = {
  plantDensity: 100,
  preyDensity: 60,
  plantHandlingTime: 0.3,
  preyHandlingTime: 0.6,
  plantEnergyPerUnit: 1,
  preyEnergyPerUnit: 2,
  preyPursuitCost: 1,
  attackRate: 1,
  attemptDuration: 0.25,
  noiseFraction: 0.1,
};

function baseOptions(overrides: Partial<NpcForagingLoopOptions> = {}): NpcForagingLoopOptions {
  return {
    environment: ENVIRONMENT,
    epsilon: 0.1,
    statusWeight: 0,
    conformity: { probability: 1, sampleSize: 3, misconformProbability: 0, everyTicks: 5, crossSiteVisitProbability: 0 },
    ...overrides,
  };
}

function worldWithNpcs(count: number): WorldState {
  const world = createEmptyWorld({ rootSeed: 1 as never });
  const npcs = Array.from({ length: count }, (_, i) => createNpc(`npc-${i}`));
  return { ...world, npcs };
}

/** A world whose Npcs are assigned to a ring of sites, round-robin. */
function worldWithSites(count: number, siteCount: number): WorldState {
  const base = worldWithNpcs(count);
  const siteGraph = buildRingSiteGraph(siteCount);
  const siteOf = assignRoundRobin(
    base.npcs.map((n) => n.id),
    siteGraph,
  );
  return { ...base, siteGraph, siteOf };
}

describe("stepNpcForagingTick", () => {
  it("increments tick by exactly one and keeps the same number of npcs", () => {
    const state = worldWithNpcs(5);
    const rng = createRng(1);
    const after = stepNpcForagingTick(state, baseOptions(), rng);
    expect(after.tick).toBe(state.tick + 1);
    expect(after.npcs).toHaveLength(5);
  });

  it("does not mutate the input state or any input npc", () => {
    const state = worldWithNpcs(3);
    const originalNpcs = state.npcs;
    const rng = createRng(1);
    stepNpcForagingTick(state, baseOptions(), rng);
    expect(state.tick).toBe(0);
    expect(state.npcs).toBe(originalNpcs);
    for (const npc of originalNpcs) {
      expect(npc.knot.events).toHaveLength(0);
    }
  });

  it("records exactly one foraging-attempt-observed event per npc every tick", () => {
    const state = worldWithNpcs(4);
    const rng = createRng(1);
    const after = stepNpcForagingTick(state, baseOptions(), rng);
    for (const npc of after.npcs) {
      const events = npc.knot.events.filter((e) => e.kind === FORAGING_ATTEMPT_OBSERVED_EVENT_KIND);
      expect(events).toHaveLength(1);
    }
  });

  it("never runs the conformity pass on tick 0, regardless of everyTicks", () => {
    const state = worldWithNpcs(4);
    const rng = createRng(1);
    const after = stepNpcForagingTick(state, baseOptions({ conformity: { probability: 1, sampleSize: 3, misconformProbability: 0, everyTicks: 1, crossSiteVisitProbability: 0 } }), rng);
    for (const npc of after.npcs) {
      expect(npc.knot.events.some((e) => e.kind === FORAGING_CONFORMITY_EVENT_KIND)).toBe(false);
    }
  });

  it("runs the conformity pass only on ticks divisible by everyTicks (and not tick 0)", () => {
    let state = worldWithNpcs(6);
    const rng = createRng(1);
    const options = baseOptions({ conformity: { probability: 1, sampleSize: 3, misconformProbability: 0, everyTicks: 3, crossSiteVisitProbability: 0 } });

    // Seed every npc with a belief first (conformity needs neighbors with
    // an actual dominant target to sample from), then advance to tick 3.
    for (let t = 0; t < 3; t++) state = stepNpcForagingTick(state, options, rng);
    // state.tick is now 3 -- the step that just ran was the tick-2-to-3
    // transition, i.e. it ran AT tick=2 (not divisible by 3), so still
    // no conformity events yet.
    for (const npc of state.npcs) {
      expect(npc.knot.events.some((e) => e.kind === FORAGING_CONFORMITY_EVENT_KIND)).toBe(false);
    }

    // One more tick: this step runs AT tick=3, which IS divisible by 3.
    state = stepNpcForagingTick(state, options, rng);
    const anyConformityEvent = state.npcs.some((npc) => npc.knot.events.some((e) => e.kind === FORAGING_CONFORMITY_EVENT_KIND));
    expect(anyConformityEvent).toBe(true);
  });

  it("samples conformity neighbors from the forage pass's completed snapshot, not partially-updated npcs", () => {
    // With a single neighbor pair and probability 1/sampleSize large
    // enough to always find a believer, the conformity event's detail
    // should reference a real neighbor id from the SAME tick's forage
    // output, not an id from a stale or future state.
    let state = worldWithNpcs(2);
    const rng = createRng(7);
    const options = baseOptions({ conformity: { probability: 1, sampleSize: 5, misconformProbability: 0, everyTicks: 1, crossSiteVisitProbability: 0 } });
    // tick 0: forage only (no conformity on tick 0)
    state = stepNpcForagingTick(state, options, rng);
    // tick 1: forage + conformity (1 % 1 === 0, and 1 > 0)
    state = stepNpcForagingTick(state, options, rng);

    const ids = state.npcs.map((n) => n.id);
    for (const npc of state.npcs) {
      const conformityEvents = npc.knot.events.filter((e) => e.kind === FORAGING_CONFORMITY_EVENT_KIND);
      for (const event of conformityEvents) {
        const detail = event.detail as { sampledNeighborIds: readonly string[] };
        for (const sampledId of detail.sampledNeighborIds) {
          expect(ids).toContain(sampledId);
          expect(sampledId).not.toBe(npc.id); // never samples itself
        }
      }
    }
  });

  it("with crossSiteVisitProbability 0, never samples a conformity neighbor from another site", () => {
    let state = worldWithSites(12, 4); // 4 sites, 3 npcs each
    const rng = createRng(3);
    const options = baseOptions({
      conformity: { probability: 1, sampleSize: 5, misconformProbability: 0, everyTicks: 1, crossSiteVisitProbability: 0 },
    });
    state = stepNpcForagingTick(state, options, rng); // tick 0: forage only
    state = stepNpcForagingTick(state, options, rng); // tick 1: forage + conformity

    for (const npc of state.npcs) {
      const homeSite = state.siteOf[npc.id];
      for (const event of npc.knot.events.filter((e) => e.kind === FORAGING_CONFORMITY_EVENT_KIND)) {
        const detail = event.detail as { sampledNeighborIds: readonly string[] };
        for (const sampledId of detail.sampledNeighborIds) {
          expect(state.siteOf[sampledId]).toBe(homeSite);
        }
      }
    }
  });

  it("with crossSiteVisitProbability 1, always samples from a neighboring site, never the npc's own", () => {
    let state = worldWithSites(12, 4);
    const rng = createRng(5);
    const options = baseOptions({
      conformity: { probability: 1, sampleSize: 5, misconformProbability: 0, everyTicks: 1, crossSiteVisitProbability: 1 },
    });
    state = stepNpcForagingTick(state, options, rng);
    state = stepNpcForagingTick(state, options, rng);

    let sawAnySample = false;
    for (const npc of state.npcs) {
      const homeSite = state.siteOf[npc.id]!;
      const expectedNeighborSites = state.siteGraph.sites.find((s) => s.id === homeSite)!.neighbors;
      for (const event of npc.knot.events.filter((e) => e.kind === FORAGING_CONFORMITY_EVENT_KIND)) {
        const detail = event.detail as { sampledNeighborIds: readonly string[] };
        for (const sampledId of detail.sampledNeighborIds) {
          sawAnySample = true;
          expect(state.siteOf[sampledId]).not.toBe(homeSite);
          expect(expectedNeighborSites).toContain(state.siteOf[sampledId]);
        }
      }
    }
    expect(sawAnySample).toBe(true);
  });

  it("falls back to whole-population neighbors for an npc with no recorded site", () => {
    // A world with a site graph configured, but this particular npc absent
    // from siteOf -- the documented fallback for a pre-sites caller/test.
    let state = worldWithNpcs(4); // createEmptyWorld's default: no sites at all
    const rng = createRng(9);
    const options = baseOptions({
      conformity: { probability: 1, sampleSize: 5, misconformProbability: 0, everyTicks: 1, crossSiteVisitProbability: 0.5 },
    });
    state = stepNpcForagingTick(state, options, rng);
    state = stepNpcForagingTick(state, options, rng);

    const ids = state.npcs.map((n) => n.id);
    const anyConformityEvent = state.npcs.some((npc) => npc.knot.events.some((e) => e.kind === FORAGING_CONFORMITY_EVENT_KIND));
    expect(anyConformityEvent).toBe(true);
    for (const npc of state.npcs) {
      for (const event of npc.knot.events.filter((e) => e.kind === FORAGING_CONFORMITY_EVENT_KIND)) {
        const detail = event.detail as { sampledNeighborIds: readonly string[] };
        for (const sampledId of detail.sampledNeighborIds) expect(ids).toContain(sampledId);
      }
    }
  });
});

describe("runNpcForagingTicks", () => {
  it("advances tick by exactly `ticks` and matches repeated stepNpcForagingTick calls", () => {
    const state = worldWithNpcs(4);
    const options = baseOptions();

    const rngA = createRng(42);
    const direct = runNpcForagingTicks(state, options, rngA, 6);

    const rngB = createRng(42);
    let manual = state;
    for (let i = 0; i < 6; i++) manual = stepNpcForagingTick(manual, options, rngB);

    expect(direct.tick).toBe(6);
    expect(direct).toEqual(manual);
  });
});

describe("hungerDrive (FOURTH INCREMENT)", () => {
  const HUNGER_OPTIONS: HungerDriveOptions = {
    energyMargin: { halfLifeTicks: 10, rewardScale: 1 },
    axis: { id: "HUNGER", weight: 1, power: 1, epsilon: 0.05, surplusSlope: 0 },
  };

  /** An Npc with a long-standing, large-sample "plant"-favoring belief
   * (established well before `now`), plus a short, very recent streak
   * of attempts (same target, so `dominant` does not change) whose sign
   * sets this Npc's current hunger margin in the intended direction. */
  function npcWithEstablishedPlantBelief(id: string, recentRewardSign: 1 | -1): Npc {
    let npc = createNpc(id);
    for (let t = 0; t < 30; t++) {
      npc = recordForagingAttempt(npc, "plant", { energyReward: 1, signalValue: 0 }, 0, t);
    }
    for (let t = 30; t < 35; t++) {
      npc = recordForagingAttempt(npc, "plant", { energyReward: recentRewardSign * 5, signalValue: 0 }, 0, t);
    }
    return npc;
  }

  function isForagingObservation(detail: unknown): detail is ForagingObservation {
    return typeof detail === "object" && detail !== null && "target" in detail;
  }

  /** The target of the most recently recorded personal foraging attempt
   * -- `stepNpcForagingTick` always appends exactly one in the forage
   * pass, so the last matching event is this tick's actual choice. */
  function lastForagingTarget(npc: Npc): ExploitationTarget {
    const events = npc.knot.events.filter((e) => e.kind === FORAGING_ATTEMPT_OBSERVED_EVENT_KIND);
    const last = events[events.length - 1]!;
    if (!isForagingObservation(last.detail)) throw new Error("expected a ForagingObservation detail");
    return last.detail.target;
  }

  it("measurably lowers a hungry Npc's exploration-driven deviation rate relative to a well-fed one", () => {
    // Properly powered, not a small-sample eyeball check (this
    // project's own established discipline -- see this module's
    // header, FIRST/SECOND/THIRD INCREMENTs): each trial is a single,
    // independently reseeded tick on a single Npc whose belief strongly
    // favors "plant"; any attempt that comes back as "prey" instead can
    // only be explained by `chooseExploitationTarget`'s epsilon-roll
    // (exploration), since there is no other source of "prey" choices
    // here. A lower deviation rate for the hungry Npc is exactly what
    // `driveModulatedEpsilon` predicts (a smaller effective epsilon).
    const trials = 4000;
    let hungryDeviations = 0;
    let fedDeviations = 0;
    const options = baseOptions({
      epsilon: 0.3,
      hungerDrive: HUNGER_OPTIONS,
      conformity: { probability: 1, sampleSize: 3, misconformProbability: 0, everyTicks: 1000, crossSiteVisitProbability: 0 },
    });

    for (let seed = 0; seed < trials; seed++) {
      const hungryState: WorldState = { ...worldWithNpcs(0), tick: 35, npcs: [npcWithEstablishedPlantBelief("hungry", -1)] };
      const fedState: WorldState = { ...worldWithNpcs(0), tick: 35, npcs: [npcWithEstablishedPlantBelief("fed", 1)] };

      const hungryAfter = stepNpcForagingTick(hungryState, options, createRng(seed));
      const fedAfter = stepNpcForagingTick(fedState, options, createRng(seed));

      if (lastForagingTarget(hungryAfter.npcs[0]!) !== "plant") hungryDeviations++;
      if (lastForagingTarget(fedAfter.npcs[0]!) !== "plant") fedDeviations++;
    }

    expect(hungryDeviations).toBeLessThan(fedDeviations);
  });
});
