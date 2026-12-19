import { describe, expect, it } from "vitest";
import type { Population, TrackedOrganism } from "./metabolism";
import { EMPTY_SPECIATION_STATE, type SpeciationState } from "./speciation";
import { buildTreeOfLife, EMPTY_TREE_OF_LIFE } from "./tree-of-life";

function organism(id: number, overrides: Partial<TrackedOrganism> = {}): TrackedOrganism {
  return {
    id,
    memberGlobIds: [],
    x: 0,
    y: 0,
    totalSize: 4,
    energy: 4,
    energyCapacity: 8,
    age: 10,
    alive: true,
    generation: 0,
    ...overrides,
  };
}

describe("buildTreeOfLife", () => {
  it("returns the shared empty structure for an empty population", () => {
    const population: Population = { organisms: [], nextId: 0 };
    expect(buildTreeOfLife(population, EMPTY_SPECIATION_STATE)).toBe(EMPTY_TREE_OF_LIFE);
  });

  it("places every root organism at generation 0 with no edges", () => {
    const population: Population = {
      organisms: [organism(1), organism(2)],
      nextId: 3,
    };
    const tree = buildTreeOfLife(population, EMPTY_SPECIATION_STATE);
    expect(tree.nodes).toHaveLength(2);
    expect(tree.edges).toHaveLength(0);
    expect(tree.nodes.every((n) => n.x === 0 && n.generation === 0)).toBe(true);
    // Deterministic, distinct slots for two roots in the same generation.
    const ys = tree.nodes.map((n) => n.y).sort((a, b) => a - b);
    expect(ys).toEqual([0, 1]);
    expect(tree.maxGeneration).toBe(0);
  });

  it("reads generation and x directly from the organism, never recomputing it", () => {
    const population: Population = {
      organisms: [
        organism(1),
        organism(2),
        organism(3, { parentIds: [1, 2], generation: 1 }),
      ],
      nextId: 4,
    };
    const tree = buildTreeOfLife(population, EMPTY_SPECIATION_STATE);
    const child = tree.nodes.find((n) => n.id === 3)!;
    expect(child.generation).toBe(1);
    expect(child.x).toBe(1);
    expect(tree.maxGeneration).toBe(1);
  });

  it("emits one edge per real parent link, both parents for a child", () => {
    const population: Population = {
      organisms: [
        organism(1),
        organism(2),
        organism(3, { parentIds: [1, 2], generation: 1 }),
      ],
      nextId: 4,
    };
    const tree = buildTreeOfLife(population, EMPTY_SPECIATION_STATE);
    expect(tree.edges).toHaveLength(2);
    expect(tree.edges).toContainEqual({ parentId: 1, childId: 3 });
    expect(tree.edges).toContainEqual({ parentId: 2, childId: 3 });
  });

  it("a child's y is the barycenter of its real parents' y, not an arbitrary value", () => {
    // Two roots at distinct y slots (0 and 1); their child should land
    // between them (preferred y = 0.5, rounds to 0 or 1 -- either is a
    // real midpoint, not some unrelated slot like 5).
    const population: Population = {
      organisms: [
        organism(1),
        organism(2),
        organism(3, { parentIds: [1, 2], generation: 1 }),
      ],
      nextId: 4,
    };
    const tree = buildTreeOfLife(population, EMPTY_SPECIATION_STATE);
    const [parentA, parentB] = [tree.nodes.find((n) => n.id === 1)!, tree.nodes.find((n) => n.id === 2)!];
    const child = tree.nodes.find((n) => n.id === 3)!;
    const midpoint = (parentA.y + parentB.y) / 2;
    expect(Math.abs(child.y - midpoint)).toBeLessThanOrEqual(1);
  });

  it("never collides two nodes in the same generation onto the same slot", () => {
    // Three children of the same two parents, all generation 1 -- all
    // would naively prefer the exact same barycenter y.
    const population: Population = {
      organisms: [
        organism(1),
        organism(2),
        organism(3, { parentIds: [1, 2], generation: 1 }),
        organism(4, { parentIds: [1, 2], generation: 1 }),
        organism(5, { parentIds: [1, 2], generation: 1 }),
      ],
      nextId: 6,
    };
    const tree = buildTreeOfLife(population, EMPTY_SPECIATION_STATE);
    const gen1Ys = tree.nodes.filter((n) => n.generation === 1).map((n) => n.y);
    expect(new Set(gen1Ys).size).toBe(gen1Ys.length);
  });

  it("carries forward real persisted compatibilityAllele/lightMetabolism, omitting them when absent", () => {
    const population: Population = {
      organisms: [
        organism(1, { compatibilityAllele: 2, lightMetabolism: 0.5 }),
        organism(2),
      ],
      nextId: 3,
    };
    const tree = buildTreeOfLife(population, EMPTY_SPECIATION_STATE);
    const withGenetics = tree.nodes.find((n) => n.id === 1)!;
    const without = tree.nodes.find((n) => n.id === 2)!;
    expect(withGenetics.compatibilityAllele).toBe(2);
    expect(withGenetics.lightMetabolism).toBe(0.5);
    expect(without.compatibilityAllele).toBeUndefined();
    expect(without.lightMetabolism).toBeUndefined();
  });

  it("carries forward dead-organism fields (causeOfDeath, diedAtTick) honestly, never evicting dead nodes", () => {
    const population: Population = {
      organisms: [organism(1, { alive: false, causeOfDeath: "starvation", diedAtTick: 42 })],
      nextId: 2,
    };
    const tree = buildTreeOfLife(population, EMPTY_SPECIATION_STATE);
    expect(tree.nodes).toHaveLength(1);
    const node = tree.nodes[0]!;
    expect(node.alive).toBe(false);
    expect(node.causeOfDeath).toBe("starvation");
    expect(node.diedAtTick).toBe(42);
  });

  it("surfaces each confirmed speciation event as a divergence marker naming exactly the three real organisms involved", () => {
    const population: Population = {
      organisms: [organism(1), organism(2), organism(3, { parentIds: [1, 2], generation: 1 })],
      nextId: 4,
    };
    const speciation: SpeciationState = {
      candidates: [],
      confirmed: [
        {
          mrcaId: 1,
          organismAId: 2,
          organismBId: 3,
          systemA: "A",
          systemB: "B",
          firstObservedTick: 10,
          confirmedAtTick: 20,
        },
      ],
    };
    const tree = buildTreeOfLife(population, speciation);
    expect(tree.divergences).toHaveLength(1);
    expect(tree.divergences[0]).toEqual({
      mrcaId: 1,
      organismAId: 2,
      organismBId: 3,
      systemA: "A",
      systemB: "B",
      confirmedAtTick: 20,
    });
  });

  it("does not propagate a divergence event's system onto any node -- only the three named organisms are ever marked", () => {
    // A fourth, unrelated organism must never pick up systemA/systemB
    // just because it shares a generation or population with the pair
    // that diverged -- this module never infers species membership.
    const population: Population = {
      organisms: [organism(1), organism(2), organism(3, { parentIds: [1, 2], generation: 1 }), organism(4, { generation: 1 })],
      nextId: 5,
    };
    const speciation: SpeciationState = {
      candidates: [],
      confirmed: [
        { mrcaId: 1, organismAId: 2, organismBId: 3, systemA: "A", systemB: "B", firstObservedTick: 10, confirmedAtTick: 20 },
      ],
    };
    const tree = buildTreeOfLife(population, speciation);
    // Node type itself carries no system field at all -- the only
    // place a system ever appears is inside `divergences`, scoped to
    // the exact pair it was measured for.
    expect(tree.nodes.find((n) => n.id === 4)).not.toHaveProperty("system");
    expect(tree.divergences).toHaveLength(1);
  });
});
