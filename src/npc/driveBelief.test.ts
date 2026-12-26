import { describe, expect, it } from "vitest";
import type { Knot, KnotEvent, Npc } from "@core/types";
import { evaluateDriveWeb } from "@ecology/driveWeb";
import { createNpc } from "./index";
import { FORAGING_ATTEMPT_OBSERVED_EVENT_KIND } from "./foragingTradition";
import type { ForagingAttemptOutcome, ForagingObservation } from "./foragingStrategy";
import { driveModulatedEpsilon, energyMarginOf, hungerDriveUrgency, type HungerDriveOptions } from "./driveBelief";

const MARGIN_OPTIONS = { halfLifeTicks: 10, rewardScale: 1 };

const AXIS = {
  id: "HUNGER" as const,
  weight: 1,
  power: 1,
  epsilon: 0.05,
  surplusSlope: 0,
};

const HUNGER_OPTIONS: HungerDriveOptions = { energyMargin: MARGIN_OPTIONS, axis: AXIS };

function withForagingEvent(npc: Npc, at: number, energyReward: number): Npc {
  const outcome: ForagingAttemptOutcome = { energyReward, signalValue: 0 };
  const observation: ForagingObservation = { target: "plant", outcome, source: "personal" };
  const event: KnotEvent = { at, kind: FORAGING_ATTEMPT_OBSERVED_EVENT_KIND, participants: [npc.id], detail: observation };
  const knot: Knot = { ...npc.knot, events: [...npc.knot.events, event] };
  return { ...npc, knot };
}

function withIrrelevantEvent(npc: Npc, at: number): Npc {
  const event: KnotEvent = { at, kind: "some-other-event-kind", participants: [npc.id], detail: { anything: true } };
  const knot: Knot = { ...npc.knot, events: [...npc.knot.events, event] };
  return { ...npc, knot };
}

describe("energyMarginOf", () => {
  it("is exactly 0.5 for an Npc with no foraging events at all", () => {
    const npc = createNpc("a");
    expect(energyMarginOf(npc, 100, MARGIN_OPTIONS)).toBe(0.5);
  });

  it("ignores non-foraging-observation events entirely", () => {
    const npc = withIrrelevantEvent(createNpc("a"), 5);
    expect(energyMarginOf(npc, 100, MARGIN_OPTIONS)).toBe(0.5);
  });

  it("rises above 0.5 after a recent run of positive rewards", () => {
    let npc = createNpc("a");
    for (let t = 0; t < 5; t++) npc = withForagingEvent(npc, t, 0.8);
    expect(energyMarginOf(npc, 5, MARGIN_OPTIONS)).toBeGreaterThan(0.5);
  });

  it("falls below 0.5 after a recent run of negative rewards", () => {
    let npc = createNpc("a");
    for (let t = 0; t < 5; t++) npc = withForagingEvent(npc, t, -0.8);
    expect(energyMarginOf(npc, 5, MARGIN_OPTIONS)).toBeLessThan(0.5);
  });

  it("saturates toward 1 for a strong, sustained, very recent positive streak", () => {
    let npc = createNpc("a");
    for (let t = 0; t < 20; t++) npc = withForagingEvent(npc, t, 5);
    expect(energyMarginOf(npc, 20, MARGIN_OPTIONS)).toBeGreaterThan(0.99);
  });

  it("saturates toward 0 for a strong, sustained, very recent negative streak", () => {
    let npc = createNpc("a");
    for (let t = 0; t < 20; t++) npc = withForagingEvent(npc, t, -5);
    expect(energyMarginOf(npc, 20, MARGIN_OPTIONS)).toBeLessThan(0.01);
  });

  it("lets a recent run of opposite-sign events outweigh one earlier, equally-strong outlier", () => {
    // NOTE: with only ONE recorded event, the weighted mean always
    // equals that event's own reward exactly, whatever "now" is -- the
    // single weight cancels out of the ratio. Decay only does anything
    // once there is more than one event to reweight AMONG; it does not
    // make a lone memory fade toward neutral "on its own" as time
    // passes with nothing new recorded (this function has no notion of
    // elapsed time without an event to anchor it). What recency
    // reweighting actually buys is demonstrated here instead: a single
    // old strong positive is outweighted by a later, more recent run of
    // moderate negatives, once enough of them have accumulated.
    const loneOutlier = withForagingEvent(createNpc("a"), 0, 10);
    let withRecentRun = loneOutlier;
    for (let t = 1; t <= 10; t++) withRecentRun = withForagingEvent(withRecentRun, t, -0.5);
    const loneMargin = energyMarginOf(loneOutlier, 10, MARGIN_OPTIONS); // saturates near 1
    const mixedMargin = energyMarginOf(withRecentRun, 10, MARGIN_OPTIONS);
    expect(loneMargin).toBeGreaterThan(0.99);
    expect(mixedMargin).toBeLessThan(loneMargin); // pulled down by the recent negative run
    expect(mixedMargin).toBeGreaterThan(0.5); // but not (yet) enough to flip the sign
  });
});

describe("hungerDriveUrgency", () => {
  it("is near 0 for an Npc deep in sustained energy surplus", () => {
    let npc = createNpc("a");
    for (let t = 0; t < 20; t++) npc = withForagingEvent(npc, t, 5);
    expect(hungerDriveUrgency(npc, 20, HUNGER_OPTIONS)).toBeCloseTo(0, 5);
  });

  it("is large for an Npc deep in sustained energy deficit", () => {
    let npc = createNpc("a");
    for (let t = 0; t < 20; t++) npc = withForagingEvent(npc, t, -5);
    expect(hungerDriveUrgency(npc, 20, HUNGER_OPTIONS)).toBeGreaterThan(5);
  });

  it("is monotonically non-increasing as the energy margin rises", () => {
    const margins = [0.05, 0.2, 0.4, 0.6, 0.8, 0.95];
    const urgencies = margins.map((margin) => {
      const config = { axes: [AXIS], couplings: [] };
      // Exercise the same engine `hungerDriveUrgency` wraps, directly
      // on a hand-picked margin, to check monotonicity independent of
      // the energy-margin-from-knot plumbing above.
      return evaluateDriveWeb(config, { HUNGER: margin }).urgencies.HUNGER;
    });
    for (let i = 1; i < urgencies.length; i++) {
      expect(urgencies[i]!).toBeLessThanOrEqual(urgencies[i - 1]!);
    }
  });
});

describe("driveModulatedEpsilon", () => {
  it("returns baseEpsilon unchanged at zero urgency", () => {
    expect(driveModulatedEpsilon(0.2, 0)).toBe(0.2);
  });

  it("shrinks monotonically as urgency rises", () => {
    const low = driveModulatedEpsilon(0.2, 1);
    const high = driveModulatedEpsilon(0.2, 10);
    expect(high).toBeLessThan(low);
    expect(low).toBeLessThan(0.2);
  });

  it("never goes negative or exceeds baseEpsilon", () => {
    for (const urgency of [0, 0.5, 3, 50, 1000]) {
      const result = driveModulatedEpsilon(0.3, urgency);
      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThanOrEqual(0.3);
    }
  });
});
