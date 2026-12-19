import { describe, expect, it } from "vitest";
import { create, setEdge } from "./model";
import { createOcean, massError, stepOcean, stored, totals } from "./ocean";

describe("provisional chemical ocean", () => {
  it("conserves all chemical inventories while accounting for external source", () => {
    const sim = create(7, "scatter", { capacity: 0, rate: 0 });
    const ocean = createOcean(sim.circles);
    for (let i = 0; i < 250; i++) stepOcean(ocean, sim.circles);
    expect(massError(ocean)).toBeLessThan(1e-7);
    expect(totals(ocean).hydrogen).toBeGreaterThan(ocean.initial.hydrogen);
  });
  it("requires exposed connections for uptake", () => {
    const sim = create(1);
    const cell = sim.circles[0]!;
    cell.graph = [0, 0, 0];
    const ocean = createOcean(sim.circles);
    stepOcean(ocean, sim.circles);
    expect(stored(ocean, cell.id, "hydrogen")).toBe(0);
    setEdge(cell.graph, 1, 6, true);
    stepOcean(ocean, sim.circles);
    expect(stored(ocean, cell.id, "hydrogen")).toBeGreaterThan(0);
    expect(massError(ocean)).toBeLessThan(1e-7);
  });
  it("replays deterministically", () => {
    const sim = create(12410, "scatter");
    const a = createOcean(sim.circles), b = createOcean(sim.circles);
    for (let i = 0; i < 100; i++) { stepOcean(a, sim.circles); stepOcean(b, sim.circles); }
    expect([...a.cells]).toEqual([...b.cells]);
    expect([...a.intracellular]).toEqual([...b.intracellular]);
  });
});
