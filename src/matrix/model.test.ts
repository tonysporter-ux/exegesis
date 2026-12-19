import { describe, expect, it } from "vitest";
import { create, diagnostics, energy, importSnapshot, INTERACTION, mutate, step } from "./model";

describe("Matrix Chemistry 001", () => {
  it("repeats exactly, including snapshot continuation and history", () => {
    const a = create(12345), b = create(12345);
    for (let i = 0; i < 250; i++) { step(a); step(b); }
    expect(a).toEqual(b);
    const restored = importSnapshot(JSON.stringify(a));
    for (let i = 0; i < 100; i++) { step(a); step(restored); }
    expect(restored).toEqual(a);
    expect(create(12346)).not.toEqual(create(12345));
  });

  it("conserves material and energy during movement, bonding, exchanges and mutation", () => {
    const s = create(10);
    const kinds = s.particles.map(p => p.kind).sort();
    for (let i = 0; i < 1000; i++) {
      step(s);
      expect(diagnostics(s).materialError).toBe(0);
      expect(diagnostics(s).energyError).toBe(0);
      expect(s.bank).toBeGreaterThanOrEqual(0);
      expect(s.reservoir).toBeGreaterThanOrEqual(0);
    }
    expect(s.particles.map(p => p.kind).sort()).toEqual(kinds);
    expect(mutate(s, 0)).toBe(true);
    expect(diagnostics(s).energyError).toBe(0);
    expect(diagnostics(s).materialError).toBe(0);
    expect(s.events.length).toBeLessThanOrEqual(100);
    expect(s.candidates.length).toBeLessThanOrEqual(100);
  });

  it("uses a symmetric contact matrix and permits both binding and unbinding", () => {
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) expect(INTERACTION[a]![b]).toBe(INTERACTION[b]![a]);
    let bound = false, unboundAfter = false;
    for (let seed = 1; seed <= 8 && !unboundAfter; seed++) {
      const s = create(seed);
      let previous = new Set(s.bonds.map(b => `${b.a},${b.b}`));
      const formed = new Set<string>();
      for (let i = 0; i < 300; i++) {
        step(s);
        const current = new Set(s.bonds.map(b => `${b.a},${b.b}`));
        for (const edge of current) if (!previous.has(edge)) { bound = true; formed.add(edge); }
        for (const edge of previous) if (!current.has(edge) && formed.has(edge)) unboundAfter = true;
        expect(energy(s)).toBe(s.initialEnergy);
        previous = current;
      }
    }
    expect(bound).toBe(true);
    expect(unboundAfter).toBe(true);
  });

  it("cannot grow without free resources and supports a fully random pool", () => {
    const s = create(42, true, 0);
    for (let i = 0; i < 200; i++) step(s);
    expect(s.particles).toHaveLength(9);
    expect(s.assemblies.every(a => a.members.length <= 9)).toBe(true);
    const random = create(42, false);
    expect(random.particles).toHaveLength(160);
    expect(random.bonds).toHaveLength(0);
    expect(random.assemblies.every(a => a.members.length === 1)).toBe(true);
    const empty = create(42, false, 0);
    step(empty);
    expect(empty.particles).toHaveLength(0);
  });

  it("only records a parent-child candidate for an actual multi-symbol split", () => {
    const s = create(10);
    let observed = 0;
    for (let i = 0; i < 1000; i++) {
      const previous = s.assemblies.map(a => ({ id: a.id, members: [...a.members] }));
      const known = new Set(s.candidates.map(c => c.child));
      step(s);
      for (const c of s.candidates.filter(c => !known.has(c.child))) {
        const parentBefore = previous.find(a => a.id === c.parent)!;
        const parent = s.assemblies.find(a => a.id === c.parent)!;
        const child = s.assemblies.find(a => a.id === c.child)!;
        expect(parentBefore).toBeDefined();
        expect(parent.members.length).toBeGreaterThanOrEqual(2);
        expect(child.members.length).toBeGreaterThanOrEqual(2);
        expect([...parent.members, ...child.members].every(id => parentBefore.members.includes(id))).toBe(true);
        observed++;
      }
    }
    expect(observed).toBeGreaterThan(0);
  });

  it("rejects malformed, overlapping, disconnected and non-conserving snapshots", () => {
    const s = create(4);
    const clone = () => JSON.parse(JSON.stringify(s));
    const overlap = clone(); overlap.particles[0].x = overlap.particles[1].x; overlap.particles[0].y = overlap.particles[1].y;
    const energyChanged = clone(); energyChanged.bank++;
    const disconnected = clone(); disconnected.assemblies[0].members.push(disconnected.assemblies[1].members[0]);
    expect(() => importSnapshot(JSON.stringify(overlap))).toThrow();
    expect(() => importSnapshot(JSON.stringify(energyChanged))).toThrow();
    expect(() => importSnapshot(JSON.stringify(disconnected))).toThrow();
    expect(() => importSnapshot("{")).toThrow();
    expect(() => importSnapshot(" ".repeat(300_001))).toThrow();
  });
});
