import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { createNpc } from "@npc/index";
import { FORAGING_ATTEMPT_OBSERVED_EVENT_KIND, FORAGING_CONFORMITY_EVENT_KIND } from "@npc/foragingTradition";
import type { ForagingEnvironment } from "@npc/foragingStrategy";
import { createEmptyWorld, type WorldState } from "./index";
import { runNpcForagingTicks, stepNpcForagingTick, type NpcForagingLoopOptions } from "./npcLoop";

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
    conformity: { probability: 1, sampleSize: 3, misconformProbability: 0, everyTicks: 5 },
    ...overrides,
  };
}

function worldWithNpcs(count: number): WorldState {
  const world = createEmptyWorld({ rootSeed: 1 as never });
  const npcs = Array.from({ length: count }, (_, i) => createNpc(`npc-${i}`));
  return { ...world, npcs };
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
    const after = stepNpcForagingTick(state, baseOptions({ conformity: { probability: 1, sampleSize: 3, misconformProbability: 0, everyTicks: 1 } }), rng);
    for (const npc of after.npcs) {
      expect(npc.knot.events.some((e) => e.kind === FORAGING_CONFORMITY_EVENT_KIND)).toBe(false);
    }
  });

  it("runs the conformity pass only on ticks divisible by everyTicks (and not tick 0)", () => {
    let state = worldWithNpcs(6);
    const rng = createRng(1);
    const options = baseOptions({ conformity: { probability: 1, sampleSize: 3, misconformProbability: 0, everyTicks: 3 } });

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
    const options = baseOptions({ conformity: { probability: 1, sampleSize: 5, misconformProbability: 0, everyTicks: 1 } });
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
