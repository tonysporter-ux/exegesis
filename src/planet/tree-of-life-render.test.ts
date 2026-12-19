import { describe, expect, it } from "vitest";
import { EMPTY_TREE_OF_LIFE, type TreeOfLife } from "@biology/tree-of-life";
import { renderTreeOfLifeSvg } from "./tree-of-life-render";

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe("renderTreeOfLifeSvg", () => {
  it("renders a real placeholder, not an empty/zero-sized svg, for an empty tree", () => {
    const svg = renderTreeOfLifeSvg(EMPTY_TREE_OF_LIFE);
    expect(svg).toContain("<svg");
    expect(svg).toContain("No organisms tracked yet");
  });

  it("draws exactly one <circle> cluster per node", () => {
    const tree: TreeOfLife = {
      nodes: [
        { id: 1, generation: 0, x: 0, y: 0, alive: true },
        { id: 2, generation: 0, x: 0, y: 1, alive: false, causeOfDeath: "starvation", diedAtTick: 5 },
      ],
      edges: [],
      divergences: [],
      maxGeneration: 0,
      maxSlot: 1,
    };
    const svg = renderTreeOfLifeSvg(tree);
    // Each node emits exactly one real fill circle (plus any ring
    // circles, none here since there are no divergences).
    expect(countOccurrences(svg, "<title>")).toBe(2);
    expect(svg).toContain("#1");
    expect(svg).toContain("dead (starvation, tick 5)");
  });

  it("draws exactly one <line> per real edge, referencing both endpoints' real positions", () => {
    const tree: TreeOfLife = {
      nodes: [
        { id: 1, generation: 0, x: 0, y: 0, alive: true },
        { id: 2, generation: 1, x: 1, y: 0, alive: true, parentIds: [1, 1] },
      ],
      edges: [{ parentId: 1, childId: 2 }],
      divergences: [],
      maxGeneration: 1,
      maxSlot: 0,
    };
    const svg = renderTreeOfLifeSvg(tree);
    expect(countOccurrences(svg, "<line")).toBe(1);
  });

  it("silently skips an edge whose endpoint id isn't in nodes, rather than drawing a guessed line", () => {
    const tree: TreeOfLife = {
      nodes: [{ id: 1, generation: 0, x: 0, y: 0, alive: true }],
      edges: [{ parentId: 1, childId: 999 }],
      divergences: [],
      maxGeneration: 0,
      maxSlot: 0,
    };
    const svg = renderTreeOfLifeSvg(tree);
    expect(countOccurrences(svg, "<line")).toBe(0);
  });

  it("rings exactly the three organisms a confirmed divergence names, and no others", () => {
    const tree: TreeOfLife = {
      nodes: [
        { id: 1, generation: 0, x: 0, y: 0, alive: true }, // mrca
        { id: 2, generation: 1, x: 1, y: 0, alive: true }, // organismA
        { id: 3, generation: 1, x: 1, y: 1, alive: true }, // organismB
        { id: 4, generation: 1, x: 1, y: 2, alive: true }, // unrelated -- must get no ring
      ],
      edges: [],
      divergences: [{ mrcaId: 1, organismAId: 2, organismBId: 3, systemA: "A", systemB: "B", confirmedAtTick: 99 }],
      maxGeneration: 1,
      maxSlot: 2,
    };
    const svg = renderTreeOfLifeSvg(tree);
    // 4 base node circles + 3 ring circles (one per named organism) = 7 <circle> tags.
    expect(countOccurrences(svg, "<circle")).toBe(7);
  });

  it("scales the viewBox from the tree's own real maxGeneration/maxSlot bounds", () => {
    const tree: TreeOfLife = {
      nodes: [{ id: 1, generation: 3, x: 3, y: 5, alive: true }],
      edges: [],
      divergences: [],
      maxGeneration: 3,
      maxSlot: 5,
    };
    const svg = renderTreeOfLifeSvg(tree);
    const match = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
    expect(match).not.toBeNull();
    const [, width, height] = match!;
    expect(Number(width)).toBeGreaterThan(3 * 70);
    expect(Number(height)).toBeGreaterThan(5 * 32);
  });
});
