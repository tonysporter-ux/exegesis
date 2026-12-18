import { describe, expect, it } from "vitest";
import { BARRIER, CELLS, MAX_STEPS, SIZE, createLab, enclosedRegions, importLab, permeability, stepLab, totals, updateCompartments } from "./model";

describe("protocell phase-field prototype", () => {
  it("conserves matter and accounts separately for imported, exported and consumed energy", () => {
    const lab = createLab(42);
    for (let i = 0; i < 500; i++) stepLab(lab);
    const total = totals(lab);
    expect(total.mass).toBeCloseTo(lab.initialMass + lab.massIn - lab.massOut, 8);
    expect(total.energy).toBeCloseTo(lab.initialEnergy + lab.energyIn - lab.energyOut - lab.energyUsed, 8);
    for (const field of [lab.food, lab.lipid, lab.waste, lab.energy]) {
      expect(field.every(x => Number.isFinite(x) && x >= 0)).toBe(true);
    }
    expect(lab.lipid.every(x => x <= 1)).toBe(true);
    expect(lab.massIn).toBeGreaterThan(0);
    expect(lab.energyUsed).toBeGreaterThan(0);
  });

  it("replays identically across a snapshot and stops at its step limit", () => {
    const a = createLab(123);
    const b = createLab(123);
    for (let i = 0; i < 75; i++) { stepLab(a); stepLab(b); }
    const restored = importLab(JSON.stringify(a));
    for (let i = 0; i < 25; i++) { stepLab(restored); stepLab(b); }
    expect(restored).toEqual(b);
    expect(createLab(124).lipid).not.toEqual(createLab(123).lipid);
    restored.step = MAX_STEPS;
    const before = JSON.stringify(restored);
    stepLab(restored);
    expect(JSON.stringify(restored)).toBe(before);
  });

  it("detects only closed barriers and reduces their permeability", () => {
    const field = Array<number>(CELLS).fill(0);
    for (let x = 10; x <= 14; x++) {
      field[10 * SIZE + x] = 0.9;
      field[14 * SIZE + x] = 0.9;
    }
    for (let y = 10; y <= 14; y++) {
      field[y * SIZE + 10] = 0.9;
      field[y * SIZE + 14] = 0.9;
    }
    expect(enclosedRegions(field).map(r => r.length)).toEqual([9]);
    field[10 * SIZE + 12] = BARRIER - 0.01;
    expect(enclosedRegions(field)).toEqual([]);
    expect(permeability(0.9, 0)).toBeLessThan(permeability(0, 0));
    expect(permeability(1, 0)).toBeGreaterThan(0);
  });

  it("tracks overlap-based separation without generating or moving inventory", () => {
    const lab = createLab(1);
    lab.lipid.fill(0);
    for (let x = 8; x <= 14; x++) {
      lab.lipid[8 * SIZE + x] = 0.9;
      lab.lipid[12 * SIZE + x] = 0.9;
    }
    for (let y = 8; y <= 12; y++) {
      lab.lipid[y * SIZE + 8] = 0.9;
      lab.lipid[y * SIZE + 14] = 0.9;
    }
    updateCompartments(lab);
    const parent = lab.compartments[0]!.id;
    for (let y = 9; y < 12; y++) lab.lipid[y * SIZE + 11] = 0.9;
    const before = totals(lab);
    updateCompartments(lab);
    expect(lab.compartments).toHaveLength(2);
    expect(lab.compartments.some(c => c.id === parent)).toBe(true);
    expect(lab.compartments.some(c => c.parent === parent)).toBe(true);
    expect(totals(lab)).toEqual(before);
    expect(lab.events.some(e => e.includes("separated"))).toBe(true);
  });

  it("rejects malformed, oversized and non-finite snapshots", () => {
    const lab = createLab(1);
    expect(() => importLab("x".repeat(1_000_001))).toThrow();
    expect(() => importLab(JSON.stringify({ ...lab, lipid: [0] }))).toThrow();
    expect(() => importLab(JSON.stringify({ ...lab, energy: lab.energy.map(() => NaN) }))).toThrow();
    expect(() => importLab(JSON.stringify({ ...lab, compartments: [{ id: 1, parent: null, cells: [CELLS] }], nextId: 2 }))).toThrow();
  });
});
