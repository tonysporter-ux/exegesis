import { describe, expect, it } from "vitest";
import { assignRoundRobin, buildRingSiteGraph, siteDistance, siteNeighbors } from "./sites";

describe("buildRingSiteGraph", () => {
  it("builds a ring where each site is adjacent to exactly its two ring-neighbors", () => {
    const graph = buildRingSiteGraph(4);
    expect(graph.sites.map((s) => s.id)).toEqual(["site-0", "site-1", "site-2", "site-3"]);
    expect(siteNeighbors(graph, "site-0").slice().sort()).toEqual(["site-1", "site-3"]);
    expect(siteNeighbors(graph, "site-2").slice().sort()).toEqual(["site-1", "site-3"]);
  });

  it("rejects fewer than 3 sites", () => {
    expect(() => buildRingSiteGraph(2)).toThrow();
    expect(() => buildRingSiteGraph(0)).toThrow();
  });

  it("returns no neighbors for an unknown site id", () => {
    const graph = buildRingSiteGraph(5);
    expect(siteNeighbors(graph, "nowhere")).toEqual([]);
  });
});

describe("siteDistance", () => {
  it("is 0 from a site to itself", () => {
    const graph = buildRingSiteGraph(5);
    expect(siteDistance(graph, "site-2", "site-2")).toBe(0);
  });

  it("is 1 between ring-adjacent sites", () => {
    const graph = buildRingSiteGraph(5);
    expect(siteDistance(graph, "site-0", "site-1")).toBe(1);
    expect(siteDistance(graph, "site-0", "site-4")).toBe(1); // wraps around
  });

  it("gives the correct shortest hop count on a 4-ring (opposite sites are distance 2)", () => {
    const graph = buildRingSiteGraph(4);
    expect(siteDistance(graph, "site-0", "site-2")).toBe(2);
  });

  it("returns -1 for a site with no path (disconnected graph)", () => {
    const graph = { sites: [{ id: "a", neighbors: [] }, { id: "b", neighbors: [] }] };
    expect(siteDistance(graph, "a", "b")).toBe(-1);
  });
});

describe("assignRoundRobin", () => {
  it("cycles npcs across sites in order", () => {
    const graph = buildRingSiteGraph(3);
    const residency = assignRoundRobin(["a", "b", "c", "d", "e"], graph);
    expect(residency).toEqual({
      a: "site-0",
      b: "site-1",
      c: "site-2",
      d: "site-0",
      e: "site-1",
    });
  });

  it("gives every site a roughly equal share for an evenly-divisible population", () => {
    const graph = buildRingSiteGraph(4);
    const ids = Array.from({ length: 16 }, (_, i) => `npc-${i}`);
    const residency = assignRoundRobin(ids, graph);
    const counts: Record<string, number> = {};
    for (const siteId of Object.values(residency)) counts[siteId] = (counts[siteId] ?? 0) + 1;
    expect(Object.values(counts)).toEqual([4, 4, 4, 4]);
  });

  it("throws for a graph with no sites", () => {
    expect(() => assignRoundRobin(["a"], { sites: [] })).toThrow();
  });
});
