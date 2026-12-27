/**
 * PROVENANCE: verbatim port of `we-drive-web-w5.test.ts` (same source
 * workspace/branch as `src/world/construction.ts` and
 * `src/world/genesis.ts` -- see those files' headers). Both
 * `./construction` and `./genesis` imports resolve as-is: this project
 * places both ported modules in `src/world/`, same as the source.
 * No logic/assertion change.
 */
import { describe, expect, it } from "vitest";
import {
  buildOneComponentAtCell,
  decayAbandonedStructures,
  evaluateStructurePhysics,
  hasComponent,
  wallCount,
} from "./construction";
import {
  advanceToEpoch,
  auditGenesisConservation,
  createBarrenGenesisWorld,
  stepGenesis,
} from "./genesis";

function setWaterConservatively(sub: { h2oSoil: Float64Array; size: number }, ci: number, target: number): void {
  const other = (ci + 1) % sub.size;
  const delta = target - sub.h2oSoil[ci]!;
  sub.h2oSoil[ci] = target;
  sub.h2oSoil[other] = sub.h2oSoil[other]! - delta;
}

describe("Phase W5 — Conserved Component-by-Component Modular Architecture", () => {
  it("builds structures one component at a time during Epoch 4, logs Knot receipts, and stays < 1e-9 conserved", () => {
    const gen = createBarrenGenesisWorld({
      width: 16,
      height: 16,
      seed: 404,
      temperatureOffsetC: -6,
      predatorCount: 2,
    });
    advanceToEpoch(gen, "E4_HUMANITY");
    expect(gen.structures.size).toBe(0);

    stepGenesis(gen, 45, true);

    expect(gen.structures.size).toBeGreaterThan(0);
    expect(gen.recentPlacements.length).toBeGreaterThan(0);

    // Every placement receipt must correspond to a Knot `component-placed` event
    const knotPlacements = gen.world.npcs.flatMap((h) =>
      h.knot.events.filter((ev) => ev.kind === "component-placed"),
    );
    expect(knotPlacements.length).toBeGreaterThan(0);

    // Exact rock + 6-pool conservation across geology, flora, wildlife, humans & built components
    const audit = auditGenesisConservation(gen);
    expect(audit.passed).toBe(true);
    expect(audit.maxAbsDrift).toBeLessThan(1e-9);
  });

  it("produces genuinely different architectural forms from cold/predator vs hot/arid environments under the same rules", () => {
    // 1. Freezing predator habitat -> hearth, palisade, enclosed walls, steep snow-shedding roof, watch platform
    const cold = createBarrenGenesisWorld({
      width: 10,
      height: 10,
      seed: 505,
      temperatureOffsetC: -18,
      predatorCount: 2,
    });
    advanceToEpoch(cold, "E4_HUMANITY");
    const coldNpc = cold.world.npcs[0]!;
    cold.world.substrate.temperatureC[coldNpc.cellIdx] = 0; // -18°C effective
    coldNpc.preservedCarb = 0; // no stored hides/meat: forces timber, not a hide dome
    coldNpc.preservedProt = 0;
    coldNpc.preservedLipid = 0;
    setWaterConservatively(cold.world.substrate, coldNpc.cellIdx, 9.0);

    for (let step = 0; step < 11; step++) {
      buildOneComponentAtCell(cold.structures, coldNpc, cold.geology, cold.world.animalWorld, 2);
    }
    const coldSite = cold.structures.get(coldNpc.cellIdx)!;
    expect(hasComponent(coldSite, "hearth")).toBe(true);
    expect(hasComponent(coldSite, "palisade")).toBe(true);
    expect(wallCount(coldSite)).toBe(4);
    // Cold roofs are either a snow-shedding alpine pitch (timber) or a hide dome when pelts are at hand.
    expect(["steep_alpine", "dome_tent"]).toContain(coldSite.roofStyle);
    expect(hasComponent(coldSite, "platform")).toBe(true);
    expect(evaluateStructurePhysics(coldSite, -18).thermalInsulation).toBeGreaterThan(0.8);

    // 2. Hot arid rain-shadow habitat -> well + posts + flat shade canopy, intentionally keeping walls open!
    const hot = createBarrenGenesisWorld({
      width: 10,
      height: 10,
      seed: 505,
      temperatureOffsetC: 10,
      predatorCount: 0,
    });
    advanceToEpoch(hot, "E4_HUMANITY");
    const hotNpc = hot.world.npcs[0]!;
    hot.world.substrate.temperatureC[hotNpc.cellIdx] = 20; // 30°C effective
    setWaterConservatively(hot.world.substrate, hotNpc.cellIdx, 6.2);

    for (let step = 0; step < 8; step++) {
      buildOneComponentAtCell(hot.structures, hotNpc, hot.geology, hot.world.animalWorld, 0);
    }
    const hotSite = hot.structures.get(hotNpc.cellIdx)!;
    expect(hasComponent(hotSite, "well")).toBe(true);
    expect(hasComponent(hotSite, "roof")).toBe(true);
    expect(hotSite.roofStyle).toBe("flat_canopy");
    expect(wallCount(hotSite)).toBeLessThanOrEqual(1); // Open-sided for ventilation!
    expect(evaluateStructurePhysics(hotSite, 30).shadeCooling).toBeGreaterThan(0.75);

    expect(auditGenesisConservation(cold).passed).toBe(true);
    expect(auditGenesisConservation(hot).passed).toBe(true);
  });

  it("conserves rock + organic matter < 1e-9 through full reverse decay of abandoned structures", () => {
    const gen = createBarrenGenesisWorld({ width: 10, height: 10, seed: 303, temperatureOffsetC: -4 });
    advanceToEpoch(gen, "E4_HUMANITY");
    const npc = gen.world.npcs[0]!;
    const ci = npc.cellIdx;
    setWaterConservatively(gen.world.substrate, ci, 9.0);

    // Place 6 physical components (hearth, foundation, posts, walls, roof)
    for (let k = 0; k < 6; k++) {
      buildOneComponentAtCell(gen.structures, npc, gen.geology, gen.world.animalWorld, 0);
    }
    const site = gen.structures.get(ci)!;
    const builtCount = site.components.length;
    expect(builtCount).toBeGreaterThanOrEqual(5);
    expect(auditGenesisConservation(gen).passed).toBe(true);

    // Abandon and decay every single component back into sediment & DOM
    const futureTick = gen.world.substrate.tick + 100;
    let totalCollapsed = 0;
    for (let t = 0; t < 400; t++) {
      totalCollapsed += decayAbandonedStructures(gen.structures, gen.geology, gen.world.substrate, futureTick + t, 10, 0.2);
    }
    expect(totalCollapsed).toBe(builtCount);
    expect(site.components.length).toBe(0);
    expect(site.peakComponents).toBe(builtCount);

    const afterDecay = auditGenesisConservation(gen);
    expect(afterDecay.passed).toBe(true);
    expect(afterDecay.maxAbsDrift).toBeLessThan(1e-9);
  });
});
