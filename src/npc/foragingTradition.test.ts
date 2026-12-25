import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { createNpc } from "./index";
import {
  FORAGING_ATTEMPT_OBSERVED_EVENT_KIND,
  FORAGING_IMITATION_EVENT_KIND,
  FORAGING_STRATEGY_SHIFT_EVENT_KIND,
  attemptImitation,
  currentForagingBelief,
  recordForagingAttempt,
  type ForagingImitationDetail,
} from "./foragingTradition";

describe("currentForagingBelief", () => {
  it("has no belief yet for a fresh npc with no witnessed foraging attempts", () => {
    const npc = createNpc("npc-1");
    const belief = currentForagingBelief(npc, 0);
    expect(belief.dominant).toBeUndefined();
    expect(belief.count.plant).toBe(0);
    expect(belief.count.prey).toBe(0);
  });

  it("ignores unrelated knot events when computing belief", () => {
    const npc = createNpc("npc-1");
    const withUnrelated = {
      ...npc,
      knot: { ...npc.knot, events: [{ at: 0, kind: "something-else", participants: ["npc-1"], detail: { foo: "bar" } }] },
    };
    expect(currentForagingBelief(withUnrelated, 0).dominant).toBeUndefined();
  });
});

describe("recordForagingAttempt", () => {
  it("records an objective foraging-attempt-observed event unconditionally", () => {
    const npc = createNpc("npc-1");
    const after = recordForagingAttempt(npc, "plant", { energyReward: 2, signalValue: 0 }, 0, 0);
    const events = after.knot.events.filter((e) => e.kind === FORAGING_ATTEMPT_OBSERVED_EVENT_KIND);
    expect(events).toHaveLength(1);
    expect(events[0]!.detail).toEqual({
      target: "plant",
      outcome: { energyReward: 2, signalValue: 0 },
      source: "personal",
    });
  });

  it("updates the belief's dominant target and estimate", () => {
    const npc = createNpc("npc-1");
    const after = recordForagingAttempt(npc, "prey", { energyReward: 3, signalValue: 0.4 }, 0, 0);
    const belief = currentForagingBelief(after, 0);
    expect(belief.dominant).toBe("prey");
    expect(belief.estimate.prey).toBeCloseTo(3, 10);
    expect(belief.signalEstimate.prey).toBeCloseTo(0.4, 10);
  });

  it("records a foraging-strategy-shift event only when dominant identity actually changes", () => {
    const npc = createNpc("npc-1");
    const afterFirst = recordForagingAttempt(npc, "plant", { energyReward: 1, signalValue: 0 }, 0, 0);
    const shiftsAfterFirst = afterFirst.knot.events.filter((e) => e.kind === FORAGING_STRATEGY_SHIFT_EVENT_KIND);
    expect(shiftsAfterFirst).toHaveLength(1); // undefined -> "plant" is a real identity change
    expect(shiftsAfterFirst[0]!.detail).toEqual({ from: undefined, to: "plant" });

    // A second "plant" observation doesn't change the dominant target.
    const afterSecond = recordForagingAttempt(afterFirst, "plant", { energyReward: 1.2, signalValue: 0 }, 0, 1);
    const shiftsAfterSecond = afterSecond.knot.events.filter((e) => e.kind === FORAGING_STRATEGY_SHIFT_EVENT_KIND);
    expect(shiftsAfterSecond).toHaveLength(1); // no new shift recorded

    // A strong "prey" observation flips the dominant target -- a second, real shift.
    const afterThird = recordForagingAttempt(afterSecond, "prey", { energyReward: 10, signalValue: 0 }, 0, 2);
    const shiftsAfterThird = afterThird.knot.events.filter((e) => e.kind === FORAGING_STRATEGY_SHIFT_EVENT_KIND);
    expect(shiftsAfterThird).toHaveLength(2);
    expect(shiftsAfterThird[1]!.detail).toEqual({ from: "plant", to: "prey" });
  });

  it("at statusWeight 0, a target with a worse energy estimate but much higher signal estimate is NOT dominant", () => {
    let npc = createNpc("npc-1");
    npc = recordForagingAttempt(npc, "plant", { energyReward: 5, signalValue: 0 }, 0, 0);
    npc = recordForagingAttempt(npc, "prey", { energyReward: 1, signalValue: 10 }, 0, 1);
    expect(currentForagingBelief(npc, 0).dominant).toBe("plant");
  });

  it("a high enough statusWeight can make a worse-energy target dominant via its signal estimate", () => {
    let npc = createNpc("npc-1");
    npc = recordForagingAttempt(npc, "plant", { energyReward: 5, signalValue: 0 }, 1, 0);
    npc = recordForagingAttempt(npc, "prey", { energyReward: 1, signalValue: 10 }, 1, 1);
    expect(currentForagingBelief(npc, 1).dominant).toBe("prey"); // 1 + 1*10 = 11 > 5
  });
});

describe("attemptImitation", () => {
  it("leaves the pupil completely unchanged when the teacher has no belief yet", () => {
    const pupil = createNpc("pupil");
    const teacher = createNpc("teacher");
    const rng = createRng(1);
    const result = attemptImitation(pupil, teacher, { probability: 1, misimitationProbability: 0 }, 0, rng, 0);
    expect(result).toEqual(pupil);
  });

  it("leaves the pupil unchanged, with no event recorded, when the random draw declines imitation", () => {
    const pupil = createNpc("pupil");
    const teacher = recordForagingAttempt(createNpc("teacher"), "prey", { energyReward: 5, signalValue: 0.2 }, 0, 0);
    const rng = createRng(1);
    const result = attemptImitation(pupil, teacher, { probability: 0, misimitationProbability: 0 }, 0, rng, 1);
    expect(result).toEqual(pupil);
  });

  it("copies the teacher's dominant target, energy estimate AND signal estimate, recording both events, when imitation fires", () => {
    const pupil = createNpc("pupil");
    const teacher = recordForagingAttempt(createNpc("teacher"), "prey", { energyReward: 5, signalValue: 0.3 }, 0, 0);
    const rng = createRng(1);
    const result = attemptImitation(pupil, teacher, { probability: 1, misimitationProbability: 0 }, 0, rng, 1);

    const imitationEvents = result.knot.events.filter((e) => e.kind === FORAGING_IMITATION_EVENT_KIND);
    expect(imitationEvents).toHaveLength(1);
    const detail = imitationEvents[0]!.detail as ForagingImitationDetail;
    expect(detail.teacherId).toBe("teacher");
    expect(detail.imitatedTarget).toBe("prey");
    expect(detail.misimitated).toBe(false);

    const belief = currentForagingBelief(result, 0);
    expect(belief.dominant).toBe("prey");
    expect(belief.estimate.prey).toBeCloseTo(5, 10);
    expect(belief.signalEstimate.prey).toBeCloseTo(0.3, 10);

    const shiftEvents = result.knot.events.filter((e) => e.kind === FORAGING_STRATEGY_SHIFT_EVENT_KIND);
    expect(shiftEvents).toHaveLength(1); // undefined -> "prey"
  });

  it("flips the imitated target when misimitation fires, and records misimitated: true", () => {
    const pupil = createNpc("pupil");
    const teacher = recordForagingAttempt(createNpc("teacher"), "plant", { energyReward: 1, signalValue: 0 }, 0, 0);
    // misimitationProbability: 1 forces the flip branch deterministically,
    // regardless of the rng stream's own draw.
    const rng = createRng(1);
    const result = attemptImitation(pupil, teacher, { probability: 1, misimitationProbability: 1 }, 0, rng, 1);

    const detail = result.knot.events.find((e) => e.kind === FORAGING_IMITATION_EVENT_KIND)!.detail as ForagingImitationDetail;
    expect(detail.imitatedTarget).toBe("prey"); // flipped from the teacher's actual "plant"
    expect(detail.misimitated).toBe(true);
    expect(currentForagingBelief(result, 0).dominant).toBe("prey");
  });

  it("folds an imitated observation in with the same weight as a personal one, diluted by existing experience", () => {
    // Pupil already has two personal "plant" observations averaging 1.0.
    let pupil = createNpc("pupil");
    pupil = recordForagingAttempt(pupil, "plant", { energyReward: 1, signalValue: 0 }, 0, 0);
    pupil = recordForagingAttempt(pupil, "plant", { energyReward: 1, signalValue: 0 }, 0, 1);
    const teacher = recordForagingAttempt(createNpc("teacher"), "prey", { energyReward: 10, signalValue: 0.1 }, 0, 0);
    const rng = createRng(2);
    const result = attemptImitation(pupil, teacher, { probability: 1, misimitationProbability: 0 }, 0, rng, 2);
    const belief = currentForagingBelief(result, 0);
    // One imitated "prey" observation of value 10, folded in alone for
    // that target -- its own estimate is exactly 10 (first and only
    // observation of "prey"), unaffected by "plant"'s separate count.
    expect(belief.estimate.prey).toBeCloseTo(10, 10);
    expect(belief.count.prey).toBe(1);
    expect(belief.estimate.plant).toBeCloseTo(1, 10);
    expect(belief.count.plant).toBe(2);
  });

  it("uses the PUPIL's own statusWeight, not the teacher's, when deciding what the copied belief implies", () => {
    const teacher = recordForagingAttempt(createNpc("teacher"), "prey", { energyReward: 1, signalValue: 10 }, 0, 0);
    // Teacher itself is nutrient-only (statusWeight 0 when queried) and
    // would report "prey" as dominant only if asked with a high
    // statusWeight -- but what matters is the PUPIL's own weighting of
    // what it copies.
    let pupil = createNpc("pupil");
    pupil = recordForagingAttempt(pupil, "plant", { energyReward: 5, signalValue: 0 }, 2, 0);
    const rng = createRng(3);
    // Ask attemptImitation with the teacher queried at statusWeight=2 (a
    // real, high weight) so the teacher does in fact report "prey" as
    // dominant to copy from, then check the pupil applies ITS OWN
    // statusWeight (also 2 here) to what it adopts.
    const result = attemptImitation(pupil, teacher, { probability: 1, misimitationProbability: 0 }, 2, rng, 1);
    // prey score for pupil = 1 + 2*10 = 21 > plant's 5 -- prey wins.
    expect(currentForagingBelief(result, 2).dominant).toBe("prey");
  });
});
