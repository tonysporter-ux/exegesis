import { describe, expect, it } from "vitest";
import type { TrackedOrganism } from "@biology/metabolism";
import type { Drive } from "@biology/drives";
import { createNpc, createNpcFromOrganism } from "./index";

function organism(energy: number, energyCapacity: number): TrackedOrganism {
  return {
    id: 1,
    memberGlobIds: [1],
    x: 0,
    y: 0,
    totalSize: 1,
    energy,
    energyCapacity,
    age: 0,
    alive: true,
    generation: 0,
  };
}

const SIMPLE_DRIVE: Drive = {
  dx: 0,
  dy: 0,
  magnitude: 0,
  components: {
    integrity: { dx: 0, dy: 0, magnitude: 0.4 },
    social: { dx: 0, dy: 0, magnitude: 0.1 },
  },
};

describe("createNpc", () => {
  it("builds an ungrounded Npc with empty knot/braid/lens and no disposition field", () => {
    const npc = createNpc("alice");
    expect(npc.id).toBe("alice");
    expect(npc.knot).toEqual({ npcId: "alice", events: [] });
    expect(npc.braid).toEqual({ npcId: "alice" });
    expect(npc.lens).toEqual({ npcId: "alice" });
    expect("disposition" in npc).toBe(false);
  });
});

describe("createNpcFromOrganism", () => {
  it("builds on top of createNpc's own knot/braid/lens -- not a separate, divergent shape", () => {
    const npc = createNpcFromOrganism("bob", organism(10, 10), SIMPLE_DRIVE);
    expect(npc.knot).toEqual({ npcId: "bob", events: [] });
    expect(npc.braid).toEqual({ npcId: "bob" });
    expect(npc.lens).toEqual({ npcId: "bob" });
  });

  it("carries a real, non-empty disposition computed from the given organism and drive", () => {
    const npc = createNpcFromOrganism("bob", organism(10, 10), SIMPLE_DRIVE);
    expect(npc.disposition.deathFear).toBe(0);
    expect(npc.disposition.dominant?.name).toBe("integrity");
  });

  it("reflects a starving organism's real deathFear, not a placeholder", () => {
    const npc = createNpcFromOrganism("carol", organism(1, 10), SIMPLE_DRIVE);
    expect(npc.disposition.deathFear).toBeCloseTo(0.9, 10);
  });
});
