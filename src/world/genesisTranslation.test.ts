import { describe, expect, it } from "vitest";
import {
  runGenesisToFounding,
  translateFoundingNpcs,
  translateGenesisToSiteGraph,
  translateGenesisToWorldState,
  type EpochHistoryEntry,
} from "./genesisTranslation";
import { EPOCH_ORDER } from "./genesis";
import { siteNeighbors } from "./sites";

/** Small, fast-to-run config shared by these tests (a handful of founding
 * NPCs on a small grid, same shape as the w4/w5 tests' smaller worlds). */
const SMALL_CONFIG = {
  width: 14,
  height: 14,
  seed: 606,
  predatorCount: 1,
  smallPreyCount: 10,
  largePreyCount: 6,
  profiles: [
    { obligateReproCost: 0.5, initialSkill: 0.4, initialToolMastery: 0.2 },
    { obligateReproCost: 0.5, initialSkill: 0.4, initialToolMastery: 0.2 },
    { obligateReproCost: 0.5, initialSkill: 0.4, initialToolMastery: 0.2 },
    { obligateReproCost: 0.5, initialSkill: 0.4, initialToolMastery: 0.2 },
  ],
};

describe("runGenesisToFounding — real observed epoch history", () => {
  it("records exactly the 6 pre-human epochs, chained and each with positive real duration", () => {
    const { epochHistory } = runGenesisToFounding(SMALL_CONFIG, 15);
    const preHuman = EPOCH_ORDER.filter((e) => e !== "E4_HUMANITY");
    expect(epochHistory.map((e) => e.epoch)).toEqual(preHuman);
    for (const e of epochHistory) {
      expect(e.ticksSpent).toBeGreaterThan(0);
      expect(e.endedAtStep - e.startedAtStep).toBe(e.ticksSpent);
    }
    // Chained: each epoch's start is the previous epoch's end.
    for (let i = 1; i < epochHistory.length; i++) {
      expect(epochHistory[i]!.startedAtStep).toBe(epochHistory[i - 1]!.endedAtStep);
    }
  });

  it("reports endedAtWorldTick honestly as 0 during E0/E1 (substrate.tick genuinely hasn't started yet), and real non-zero ticks once it has", () => {
    const { gen, epochHistory } = runGenesisToFounding(SMALL_CONFIG, 15);
    const byEpoch = Object.fromEntries(epochHistory.map((e) => [e.epoch, e]));
    expect(byEpoch["E0_TECTONICS"]!.endedAtWorldTick).toBe(0);
    expect(byEpoch["E1_HYDROLOGY"]!.endedAtWorldTick).toBe(0);
    expect(byEpoch["E1B_MICROBIAL"]!.endedAtWorldTick).toBeGreaterThan(0);
    expect(byEpoch["E2_FLORA"]!.endedAtWorldTick).toBeGreaterThan(byEpoch["E1B_MICROBIAL"]!.endedAtWorldTick);
    const lastPreHuman = epochHistory[epochHistory.length - 1]!;
    expect(lastPreHuman.epoch).toBe("E3B_HOMINID");
    // The real substrate clock humanoid gameplay Knot events share: this
    // transition's endedAtWorldTick is strictly less than the current
    // substrate.tick, since 15 further ticks of real E4 gameplay ran after it.
    expect(lastPreHuman.endedAtWorldTick).toBeLessThan(gen.world.substrate.tick);
    expect(lastPreHuman.endedAtWorldTick).toBeGreaterThan(0);
  });

  it("is deterministic across independent runs with the same config", () => {
    const a = runGenesisToFounding(SMALL_CONFIG, 15);
    const b = runGenesisToFounding(SMALL_CONFIG, 15);
    expect(a.epochHistory).toEqual(b.epochHistory);
    expect(a.gen.foundingCell).toBe(b.gen.foundingCell);
    expect(a.gen.world.npcs.map((h) => ({ cell: h.cellIdx, action: h.lastAction }))).toEqual(
      b.gen.world.npcs.map((h) => ({ cell: h.cellIdx, action: h.lastAction })),
    );
  });

  it("E3B_HOMINID's entry carries a real, already-computed extinction outcome -- and no other epoch gets this field", () => {
    // SMALL_CONFIG/seed 606 itself stopped being an extinction case once
    // the hominid rung's species-diversity split (hominid_forager/
    // hominid_hunter, with genuinely different huntingSkill) was added --
    // a real behavioral change, not a bug: individual-level diversity
    // shifts this scenario's real population dynamics (measured: now
    // {spawnedCount: 10, survivorCount: 2, extinct: false}). seed=1 on
    // the SAME config is a real, found-by-search case that still goes
    // fully extinct under the new dynamics, so it's used here instead to
    // keep real coverage of the extinct===true path.
    const { epochHistory } = runGenesisToFounding({ ...SMALL_CONFIG, seed: 1 }, 15);
    const e3b = epochHistory.find((e) => e.epoch === "E3B_HOMINID")!;
    expect(e3b.hominidOutcome).toEqual({ spawnedCount: 6, survivorCount: 0, extinct: true });
    for (const e of epochHistory) {
      if (e.epoch !== "E3B_HOMINID") expect(e.hominidOutcome).toBeUndefined();
    }
  });

  it("E3B_HOMINID's entry reports a real, nonzero survivor count when the hominid rung actually leaves survivors", () => {
    const { epochHistory } = runGenesisToFounding({ width: 20, height: 20, seed: 404, hominidCount: 6 }, 15);
    const e3b = epochHistory.find((e) => e.epoch === "E3B_HOMINID")!;
    // Exact numbers independently confirmed for this seed/config in
    // genesis.test.ts's own Epoch 3B/4 tests -- spawnedCount can exceed
    // the hominidCount:6 override because real in-epoch reproduction adds
    // more individuals beyond the initial colonization.
    expect(e3b.hominidOutcome).toEqual({ spawnedCount: 9, survivorCount: 4, extinct: false });
  });
});

describe("translateGenesisToSiteGraph — real terrain adjacency", () => {
  it("builds one site per distinct occupied cell, with a well-formed, symmetric neighbor graph", () => {
    const { gen } = runGenesisToFounding(SMALL_CONFIG, 15);
    const { siteGraph, siteOf } = translateGenesisToSiteGraph(gen);

    const occupiedCells = new Set(gen.world.npcs.map((h) => h.cellIdx));
    expect(siteGraph.sites.length).toBe(occupiedCells.size);

    // Every founding NPC maps to a real site in the graph.
    for (const h of gen.world.npcs) {
      const site = siteOf[h.id];
      expect(site).toBeDefined();
      expect(siteGraph.sites.some((s) => s.id === site)).toBe(true);
    }

    // Neighbor relation is symmetric and never self-referential.
    for (const site of siteGraph.sites) {
      expect(site.neighbors).not.toContain(site.id);
      for (const n of site.neighbors) {
        expect(siteNeighbors(siteGraph, n)).toContain(site.id);
      }
    }
  });

  it("is deterministic (same genesis state -> same site ids and adjacency) and respects a tighter adjacency radius", () => {
    const { gen } = runGenesisToFounding(SMALL_CONFIG, 15);
    const wide = translateGenesisToSiteGraph(gen, 3);
    const narrow = translateGenesisToSiteGraph(gen, 1);

    expect(wide.siteGraph.sites.map((s) => s.id).sort()).toEqual(narrow.siteGraph.sites.map((s) => s.id).sort());
    // A tighter radius can only remove edges relative to a wider one, never add new ones.
    for (const site of narrow.siteGraph.sites) {
      const wideSite = wide.siteGraph.sites.find((s) => s.id === site.id)!;
      for (const n of site.neighbors) {
        expect(wideSite.neighbors).toContain(n);
      }
    }

    const again = translateGenesisToSiteGraph(gen, 3);
    expect(again.siteGraph).toEqual(wide.siteGraph);
    expect(again.siteOf).toEqual(wide.siteOf);
  });
});

describe("translateFoundingNpcs — real Knot history, nothing fabricated", () => {
  it("carries over real gameplay events and prepends only epoch-history + founding-arrival events", () => {
    const { gen, epochHistory } = runGenesisToFounding(SMALL_CONFIG, 40);
    const npcs = translateFoundingNpcs(gen, epochHistory);

    expect(npcs.length).toBe(gen.world.npcs.length);

    for (const npc of npcs) {
      const kinds = npc.knot.events.map((e) => e.kind);
      const epochHistoryCount = kinds.filter((k) => k === "epoch-history").length;
      const arrivalCount = kinds.filter((k) => k === "founding-arrival").length;
      expect(epochHistoryCount).toBe(epochHistory.length);
      expect(arrivalCount).toBe(1);
      // Never a fabricated narrative kind this module's header disclaims.
      expect(kinds).not.toContain("drought");
      expect(kinds).not.toContain("migration");

      // Prepended history events all occur at or before any real gameplay
      // event this NPC actually accumulated during the run.
      const arrivalEvent = npc.knot.events.find((e) => e.kind === "founding-arrival")!;
      const gameplayEvents = npc.knot.events.filter(
        (e) => e.kind !== "epoch-history" && e.kind !== "founding-arrival",
      );
      for (const ev of gameplayEvents) {
        expect(ev.at).toBeGreaterThanOrEqual(arrivalEvent.at);
      }
    }

    // At least one real gameplay event kind (hunt-success, windfall-shared,
    // or component-placed) shows up somewhere across the founding band
    // after 40 ticks of real E4 play.
    const allGameplayKinds = new Set(
      npcs.flatMap((n) => n.knot.events.map((e) => e.kind)).filter((k) => k !== "epoch-history" && k !== "founding-arrival"),
    );
    expect(allGameplayKinds.size).toBeGreaterThan(0);
  });

  it("is bit-for-bit deterministic across independent runs with the same config", () => {
    const a = runGenesisToFounding(SMALL_CONFIG, 40);
    const b = runGenesisToFounding(SMALL_CONFIG, 40);
    const npcsA = translateFoundingNpcs(a.gen, a.epochHistory);
    const npcsB = translateFoundingNpcs(b.gen, b.epochHistory);

    expect(npcsA.map((n) => n.id)).toEqual(npcsB.map((n) => n.id));
    expect(npcsA.map((n) => n.knot.events.length)).toEqual(npcsB.map((n) => n.knot.events.length));
    expect(npcsA.map((n) => n.knot.events)).toEqual(npcsB.map((n) => n.knot.events));
  });

  it("carries the real hominidOutcome into the E3B_HOMINID epoch-history event's detail, and no other epoch's", () => {
    const { gen, epochHistory } = runGenesisToFounding(SMALL_CONFIG, 15);
    const e3b = epochHistory.find((e) => e.epoch === "E3B_HOMINID")!;
    expect(e3b.hominidOutcome).toBeDefined();
    const npcs = translateFoundingNpcs(gen, epochHistory);
    for (const npc of npcs) {
      for (const ev of npc.knot.events) {
        if (ev.kind !== "epoch-history") continue;
        const detail = ev.detail as { epoch: string; hominidOutcome?: unknown };
        if (detail.epoch === "E3B_HOMINID") {
          expect(detail.hominidOutcome).toEqual(e3b.hominidOutcome);
        } else {
          expect(detail.hominidOutcome).toBeUndefined();
        }
      }
    }
  });
});

describe("translateGenesisToWorldState — ready-to-step integration point", () => {
  it("assembles a WorldState whose siteOf/siteGraph/npcs are mutually consistent", () => {
    const { gen, epochHistory } = runGenesisToFounding(SMALL_CONFIG, 15);
    const world = translateGenesisToWorldState(gen, epochHistory, { rootSeed: SMALL_CONFIG.seed, label: "test" });

    expect(world.npcs.length).toBe(gen.world.npcs.length);
    expect(world.tick).toBe(gen.world.substrate.tick);

    for (const npc of world.npcs) {
      const site = world.siteOf[npc.id];
      expect(site).toBeDefined();
      expect(world.siteGraph.sites.some((s) => s.id === site)).toBe(true);
    }
  });

  it("satisfies EpochHistoryEntry's own shape (sanity on the exported type)", () => {
    const entry: EpochHistoryEntry = {
      epoch: "E0_TECTONICS",
      startedAtStep: 0,
      endedAtStep: 10,
      ticksSpent: 10,
      endedAtWorldTick: 0,
    };
    expect(entry.endedAtStep - entry.startedAtStep).toBe(entry.ticksSpent);
  });
});
