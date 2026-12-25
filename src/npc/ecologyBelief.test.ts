import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { createNpc } from "./index";
import { generatePopulationObservations } from "./ecologyInference";
import {
  ECOLOGY_BELIEF_SHIFT_EVENT_KIND,
  ECOLOGY_POPULATION_OBSERVED_EVENT_KIND,
  currentEcologyBelief,
  recordEcologyBeliefCheckpoint,
  recordEcologyObservation,
} from "./ecologyBelief";

describe("recordEcologyObservation", () => {
  it("records an objective ecology-population-observed event per witnessed reading, without computing any belief", () => {
    let npc = createNpc("shepherd-1");
    npc = recordEcologyObservation(npc, { time: 0, logResource: 2, logHerbivore: 1.5, logPredator: 0.5 }, 0);
    npc = recordEcologyObservation(npc, { time: 20, logResource: 2.1, logHerbivore: 1.6, logPredator: 0.6 }, 1);
    const observed = npc.knot.events.filter((e) => e.kind === ECOLOGY_POPULATION_OBSERVED_EVENT_KIND);
    expect(observed).toHaveLength(2);
  });

  it("preserves extra fields of a wider Npc subtype (generic over N extends Npc)", () => {
    const npc = { ...createNpc("shepherd-1"), extra: "kept" };
    const after = recordEcologyObservation(npc, { time: 0, logResource: 2, logHerbivore: 1.5, logPredator: 0.5 }, 0);
    expect(after.extra).toBe("kept");
  });
});

describe("currentEcologyBelief", () => {
  it("has no belief yet for a fresh npc with no witnessed readings", () => {
    const belief = currentEcologyBelief(createNpc("shepherd-1"), { sigma: 0.1 });
    expect(belief.observationCount).toBe(0);
    expect(belief.inferred).toBeUndefined();
  });
});

describe("recordEcologyBeliefCheckpoint", () => {
  it("end-to-end: a shepherd-npc witnessing real integrateTriTrophic-backed population readings forms a genuinely shifting belief, recorded in its own knot", () => {
    // Every reading below comes from the REAL, already-tested
    // integrateTriTrophic (via ecologyInference.ts's
    // generatePopulationObservations), at a hidden true carrying
    // capacity the npc is never told. K=50, sigma=0.1,
    // observeEveryTimeUnits=20 (sparse -- a real naturalist doesn't
    // get an hourly headcount) was directly verified beforehand (see
    // docs/ARCHITECTURE.md) to produce a genuine belief shift: the
    // very first reading alone supports no more than "no real
    // dynamics" (one data point can't distinguish a dynamic model from
    // a constant), while the second reading already tips the balance
    // to the correct destabilized-dynamics hypothesis.
    const rng = createRng(1);
    const readings = generatePopulationObservations(50, { totalTimeUnits: 600, observeEveryTimeUnits: 20, sigma: 0.1 }, rng);
    const options = { sigma: 0.1, gridStep: 2 };

    let npc = createNpc("shepherd-1");
    let belief = currentEcologyBelief(npc, options); // no readings yet: no belief
    let shiftCount = 0;

    for (let i = 0; i < readings.length; i++) {
      npc = recordEcologyObservation(npc, readings[i]!, i);
      // A real shepherd doesn't re-derive their whole theory after
      // every single sighting (see ecologyBelief.ts's own header on
      // why this is a separate, caller-scheduled step) -- checked here
      // after every reading only because this test is specifically
      // about when the shift happens, not because that's the
      // realistic cadence.
      const checkpoint = recordEcologyBeliefCheckpoint(npc, belief, options, i);
      if (checkpoint.npc.knot.events.length > npc.knot.events.length) shiftCount++;
      npc = checkpoint.npc;
      belief = checkpoint.belief;
    }

    expect(belief.observationCount).toBe(readings.length);
    expect(belief.inferred).toBeDefined();
    expect(belief.inferred!.comparison.bestByBic).toBe("freely-fit-K");
    expect(Math.abs(belief.inferred!.recoveredCarryingCapacity - 50)).toBeLessThanOrEqual(5);

    // At least one real belief-shift event landed in the npc's own
    // objective history as evidence accumulated.
    const shiftEvents = npc.knot.events.filter((e) => e.kind === ECOLOGY_BELIEF_SHIFT_EVENT_KIND);
    expect(shiftEvents.length).toBeGreaterThan(0);
    expect(shiftCount).toBe(shiftEvents.length);
  });
});
