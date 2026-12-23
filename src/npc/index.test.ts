import { describe, expect, it } from "vitest";
import type { TrackedOrganism } from "@biology/metabolism";
import type { Drive } from "@biology/drives";
import {
  createNpc,
  createNpcFromOrganism,
  updateDisposition,
  DISPOSITION_SHIFT_EVENT_KIND,
} from "./index";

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

const INTEGRITY_DOMINANT: Drive = {
  dx: 0,
  dy: 0,
  magnitude: 0,
  components: {
    integrity: { dx: 0, dy: 0, magnitude: 0.9 },
    social: { dx: 0, dy: 0, magnitude: 0.1 },
  },
};

const SOCIAL_DOMINANT: Drive = {
  dx: 0,
  dy: 0,
  magnitude: 0,
  components: {
    integrity: { dx: 0, dy: 0, magnitude: 0.1 },
    social: { dx: 0, dy: 0, magnitude: 0.9 },
  },
};

const NEITHER_DOMINANT: Drive = {
  dx: 0,
  dy: 0,
  magnitude: 0,
  components: {
    integrity: { dx: 0, dy: 0, magnitude: 0 },
    social: { dx: 0, dy: 0, magnitude: 0 },
  },
};

describe("updateDisposition", () => {
  it("always refreshes disposition to the newly computed value, even with no dominant change", () => {
    const npc = createNpcFromOrganism("dave", organism(10, 10), INTEGRITY_DOMINANT);
    const next = updateDisposition(npc, organism(2, 10), INTEGRITY_DOMINANT, 5);
    expect(next.disposition.deathFear).toBeCloseTo(0.8, 10);
    expect(next.disposition.dominant?.name).toBe("integrity");
  });

  it("records no KnotEvent when the dominant desire's name is unchanged", () => {
    const npc = createNpcFromOrganism("dave", organism(10, 10), INTEGRITY_DOMINANT);
    const next = updateDisposition(npc, organism(10, 10), INTEGRITY_DOMINANT, 5);
    expect(next.knot.events).toHaveLength(0);
  });

  it("records a real KnotEvent when the dominant desire's name actually changes", () => {
    const npc = createNpcFromOrganism("dave", organism(10, 10), INTEGRITY_DOMINANT);
    const next = updateDisposition(npc, organism(10, 10), SOCIAL_DOMINANT, 7);
    expect(next.knot.events).toHaveLength(1);
    const event = next.knot.events[0]!;
    expect(event.kind).toBe(DISPOSITION_SHIFT_EVENT_KIND);
    expect(event.at).toBe(7);
    expect(event.participants).toEqual(["dave"]);
    expect(event.detail).toEqual({ from: "integrity", to: "social" });
  });

  it("treats a transition to no dominant desire at all as a real change", () => {
    const npc = createNpcFromOrganism("dave", organism(10, 10), INTEGRITY_DOMINANT);
    const next = updateDisposition(npc, organism(10, 10), NEITHER_DOMINANT, 3);
    expect(next.knot.events).toHaveLength(1);
    expect(next.knot.events[0]!.detail).toEqual({ from: "integrity", to: undefined });
  });

  it("records nothing across repeated calls that both land on no dominant desire", () => {
    const npc = createNpcFromOrganism("dave", organism(10, 10), NEITHER_DOMINANT);
    const next = updateDisposition(npc, organism(5, 10), NEITHER_DOMINANT, 9);
    expect(next.knot.events).toHaveLength(0);
  });

  it("accumulates events across repeated real transitions rather than overwriting the knot", () => {
    const npc = createNpcFromOrganism("dave", organism(10, 10), INTEGRITY_DOMINANT);
    const afterFirst = updateDisposition(npc, organism(10, 10), SOCIAL_DOMINANT, 1);
    const afterSecond = updateDisposition(afterFirst, organism(10, 10), INTEGRITY_DOMINANT, 2);
    expect(afterSecond.knot.events).toHaveLength(2);
    expect(afterSecond.knot.events[0]!.detail).toEqual({ from: "integrity", to: "social" });
    expect(afterSecond.knot.events[1]!.detail).toEqual({ from: "social", to: "integrity" });
  });
});
