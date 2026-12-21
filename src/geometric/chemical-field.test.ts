import { describe, expect, it } from "vitest";
import { AREA_RADIUS, cellKey, create, diagnostics, edgeCount, energy, hasEdge, material, mutate, setEdge, emptyGraph, MAX_INTEGRITY, GROW_COST } from "./model";
import {
  AREA_RADIUS_FIELD, DIFFUSION_RATE, INITIAL_CONCENTRATION_MAX, NUM_SPECIES, RECEPTOR_PAIRS, UPKEEP_RATE, UPTAKE_RATE, DIVISION_THRESHOLD,
  applyUpkeep, attemptDivision, createChemicalField, exploitField, stepChemicalField, totalField,
} from "./chemical-field";

describe("chemical field", () => {
  it("keeps AREA_RADIUS_FIELD in lockstep with model.ts's own real AREA_RADIUS", () => {
    // Guards against the two constants silently drifting apart -- see
    // this module's header comment on why they are not directly
    // imported from one another.
    expect(AREA_RADIUS_FIELD).toBe(AREA_RADIUS);
  });

  it("seeds every real in-area cell, each within [0, INITIAL_CONCENTRATION_MAX) for every species, deterministically for the same seed", () => {
    const a = createChemicalField(777);
    const b = createChemicalField(777);
    expect(a.cells.size).toBeGreaterThan(0);
    expect(a.cells.size).toBe(b.cells.size);
    for (const [id, concentrations] of a.cells) {
      expect(concentrations).toHaveLength(NUM_SPECIES);
      for (const value of concentrations) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(INITIAL_CONCENTRATION_MAX);
      }
      expect(b.cells.get(id)).toEqual(concentrations);
    }
    expect(createChemicalField(778)).not.toEqual(createChemicalField(777));
  });

  it("defines exactly NUM_SPECIES distinct, valid diametric receptor chords", () => {
    expect(RECEPTOR_PAIRS).toHaveLength(NUM_SPECIES);
    const seen = new Set<string>();
    for (const [a, b] of RECEPTOR_PAIRS) {
      expect(a).not.toBe(b);
      seen.add(`${a},${b}`);
    }
    expect(seen.size).toBe(NUM_SPECIES);
  });

  it("diffusion exactly conserves each species' total quantity across the whole field (within floating-point tolerance)", () => {
    const field = createChemicalField(42);
    const before = totalField(field);
    for (let i = 0; i < 50; i++) stepChemicalField(field);
    const after = totalField(field);
    for (let k = 0; k < NUM_SPECIES; k++) expect(after[k]!).toBeCloseTo(before[k]!, 6);
  });

  it("diffusion actually smooths an artificial spike toward its neighbors over time", () => {
    const field = createChemicalField(1);
    // Zero every cell first so the center/neighbor pair below is the
    // field's only real source of flux -- otherwise the neighbor's
    // own other five (randomly seeded) neighbors would also feed it
    // during this same tick, and the exact single-pair prediction
    // below would no longer hold.
    for (const concentrations of field.cells.values()) concentrations.fill(0);
    const centerId = cellKey(0, 0), neighborId = cellKey(1, 0);
    field.cells.set(centerId, [100, 0, 0]);
    field.cells.set(neighborId, [0, 0, 0]);
    stepChemicalField(field);
    const centerAfter = field.cells.get(centerId)![0]!;
    const neighborAfter = field.cells.get(neighborId)![0]!;
    expect(centerAfter).toBeLessThan(100);
    expect(neighborAfter).toBeGreaterThan(0);
    // Exact flux this module's own documented formula predicts for one neighbor pair.
    expect(neighborAfter).toBeCloseTo(100 * DIFFUSION_RATE * 0.5, 6);
  });

  it("a circle with none of the receptor chords absorbs nothing, and the field is untouched", () => {
    const state = create(5, "cluster");
    for (const c of state.circles) c.graph = emptyGraph();
    const field = createChemicalField(5);
    const before = totalField(field);
    exploitField(state, field);
    expect(totalField(field)).toEqual(before);
    expect(field.totalAbsorbed.every((v) => v === 0)).toBe(true);
  });

  it("a circle with exactly one receptor chord absorbs only that species, crediting its own energy and the field's totalAbsorbed by the identical amount", () => {
    const state = create(9, "cluster");
    const circle = state.circles[0]!;
    circle.q = 0; circle.r = 0;
    circle.graph = emptyGraph();
    const [a, b] = RECEPTOR_PAIRS[1]!; // species index 1 only
    setEdge(circle.graph, a, b, true);
    const field = createChemicalField(9);
    field.cells.set(cellKey(0, 0), [5, 5, 5]);
    const energyBefore = circle.energy, injectedBefore = state.injected;

    exploitField(state, field);

    expect(field.cells.get(cellKey(0, 0))![0]).toBe(5); // species 0 untouched
    expect(field.cells.get(cellKey(0, 0))![1]).toBe(5 - UPTAKE_RATE); // species 1 drawn down
    expect(field.cells.get(cellKey(0, 0))![2]).toBe(5); // species 2 untouched
    expect(circle.energy).toBeCloseTo(energyBefore + UPTAKE_RATE, 6);
    expect(state.injected).toBeCloseTo(injectedBefore + UPTAKE_RATE, 6);
    expect(field.totalAbsorbed[1]).toBeCloseTo(UPTAKE_RATE, 6);
    expect(field.totalAbsorbed[0]).toBe(0);
  });

  it("uptake is capped at UPTAKE_RATE even when the cell holds far more", () => {
    const state = create(3, "cluster");
    const circle = state.circles[0]!;
    circle.q = 0; circle.r = 0; circle.graph = emptyGraph();
    const [a, b] = RECEPTOR_PAIRS[0]!;
    setEdge(circle.graph, a, b, true);
    const field = createChemicalField(3);
    field.cells.set(cellKey(0, 0), [999, 0, 0]);
    exploitField(state, field);
    expect(field.cells.get(cellKey(0, 0))![0]).toBe(999 - UPTAKE_RATE);
  });

  it("never absorbs more than the cell actually holds, even past UPTAKE_RATE", () => {
    const state = create(3, "cluster");
    const circle = state.circles[0]!;
    circle.q = 0; circle.r = 0; circle.graph = emptyGraph();
    const [a, b] = RECEPTOR_PAIRS[0]!;
    setEdge(circle.graph, a, b, true);
    const field = createChemicalField(3);
    field.cells.set(cellKey(0, 0), [0.1, 0, 0]);
    exploitField(state, field);
    expect(field.cells.get(cellKey(0, 0))![0]).toBeCloseTo(0, 6);
    expect(field.totalAbsorbed[0]).toBeCloseTo(0.1, 6);
  });

  it("routes uptake through model.ts's own injected counter, keeping its real energy() ledger check balanced", () => {
    const state = create(11, "scatter");
    state.rate = 0; // disable model.ts's own flat reservoir input -- isolate the field as the only input
    // Give every circle a real receptor chord via model.ts's own mutate(), paying its real cost.
    for (const c of state.circles) {
      c.energy = 10; c.reserve = 5;
      const [a, b] = RECEPTOR_PAIRS[0]!;
      mutate(state, c.id, a, b);
    }
    // Manually boosting circle.energy/reserve above moved the real
    // starting point the ledger is measured from -- rebaseline it
    // exactly as model.ts's own tests do for hand-built State objects
    // (see model.test.ts's own `pair()` helper), rather than letting
    // a self-inflicted pre-existing imbalance masquerade as one this
    // module caused.
    state.initialEnergy = energy(state);
    state.initialMaterial = material(state);
    const field = createChemicalField(11);
    exploitField(state, field);
    const d = diagnostics(state);
    expect(d.energyError).toBeCloseTo(0, 6);
  });
});

describe("natural limits: metabolic upkeep and starvation", () => {
  it("charges every circle UPKEEP_RATE regardless of its own action, crediting state.heat the identical amount", () => {
    const state = create(1, "cluster");
    const field = createChemicalField(1);
    const energyBefore = state.circles.map((c) => c.energy);
    const heatBefore = state.heat;
    applyUpkeep(state, field);
    state.circles.forEach((c, i) => expect(c.energy).toBeCloseTo(energyBefore[i]! - UPKEEP_RATE, 6));
    expect(state.heat).toBeCloseTo(heatBefore + UPKEEP_RATE * state.circles.length, 6);
  });

  it("a circle with enough energy to cover upkeep keeps its chords and bonds", () => {
    const state = create(2, "cluster");
    const field = createChemicalField(2);
    const c = state.circles[0]!;
    c.energy = 10;
    const chordsBefore = edgeCount(c.graph);
    applyUpkeep(state, field);
    expect(edgeCount(c.graph)).toBe(chordsBefore);
    expect(c.integrity).toBe(MAX_INTEGRITY);
  });

  it("a circle driven negative by upkeep starves: chords shed to reserve, graph emptied, integrity restored, bonds released", () => {
    const state = create(2, "cluster");
    const field = createChemicalField(2);
    const c = state.circles[0]!;
    c.energy = 0.1; // less than UPKEEP_RATE -- will go negative
    c.graph = emptyGraph();
    setEdge(c.graph, 0, 4, true);
    setEdge(c.graph, 2, 8, true);
    const reserveBefore = c.reserve;
    // create() never forms bonds itself (those only arise from a real
    // `step()`'s own adhere roll) -- push one directly, the same plain
    // mutable-data convention model.ts's own tests use throughout.
    const neighbor = state.circles[1]!;
    state.bonds.push({ a: c.id, b: neighbor.id });

    applyUpkeep(state, field);

    expect(edgeCount(c.graph)).toBe(0);
    expect(c.reserve).toBe(reserveBefore + 2);
    expect(c.integrity).toBe(MAX_INTEGRITY);
    expect(c.energy).toBeGreaterThanOrEqual(0); // clamped, then given whatever small bootstrap state.heat could afford -- see the dedicated bootstrap tests below for the exact amount
    expect(state.bonds.some((b) => b.a === c.id || b.b === c.id)).toBe(false);
  });

  it("starving leaves the circle with a small bootstrap (capped at GROW_COST) pulled back out of state.heat, rather than exactly 0 -- found by actually running the lab: without this, a chordless, zero-energy circle can never earn again (field access needs a chord; growing one back costs more energy than it has) and the whole population permanently flatlines within ~20 ticks", () => {
    const state = create(2, "cluster");
    const field = createChemicalField(2);
    const c = state.circles[0]!;
    c.energy = 0.1; // will go negative under upkeep
    state.heat = 100; // plenty already banked, so the bootstrap is capped by GROW_COST itself, not by scarcity -- isolates this assertion from exactly how much heat this tick's own upkeep happened to credit first

    applyUpkeep(state, field);

    expect(c.energy).toBeCloseTo(GROW_COST, 6);
  });

  it("the bootstrap never manufactures energy: when state.heat has almost nothing banked yet, it tops the circle up only as far as the heat actually allows", () => {
    const state = create(2, "cluster");
    const field = createChemicalField(2);
    const c = state.circles[0]!; // processed first in applyUpkeep's own iteration order (cluster mode's center circle, added first by create())
    c.energy = 0.1;
    state.heat = 0; // nothing banked yet; this circle's own upkeep credit is the only heat that will exist by the time it starves

    applyUpkeep(state, field);

    // By hand: 0.1 - UPKEEP_RATE(0.3) = -0.2, crediting heat to 0.3; the
    // clamp absorbs the -0.2 back into heat (-> 0.1); bootstrap =
    // min(GROW_COST, 0.1) = 0.1.
    expect(c.energy).toBeCloseTo(0.1, 6);
    expect(c.energy).toBeLessThan(GROW_COST);
  });

  it("logs a starvation event under the existing 'fragment' rule, bumps its shared count AND field.starved specifically", () => {
    const state = create(2, "cluster");
    const field = createChemicalField(2);
    const c = state.circles[0]!;
    c.energy = 0;
    const fragmentCountBefore = state.counts.fragment;
    const starvedBefore = field.starved;
    applyUpkeep(state, field);
    expect(state.counts.fragment).toBe(fragmentCountBefore + 1);
    expect(field.starved).toBe(starvedBefore + 1);
    const lastEvent = state.events[state.events.length - 1]!;
    expect(lastEvent.rule).toBe("fragment");
    expect(lastEvent.circle).toBe(c.id);
    expect(lastEvent.text).toContain("starved");
  });

  it("the boundary is exact: energy landing at precisely 0 after upkeep does not starve", () => {
    const state = create(2, "cluster");
    const field = createChemicalField(2);
    const c = state.circles[0]!;
    c.energy = UPKEEP_RATE; // lands exactly at 0, never negative
    const chordsBefore = edgeCount(c.graph);
    const starvedBefore = field.starved;
    applyUpkeep(state, field);
    expect(c.energy).toBe(0);
    expect(edgeCount(c.graph)).toBe(chordsBefore); // untouched -- did not starve
    expect(field.starved).toBe(starvedBefore);
  });

  it("keeps model.ts's own real energy() AND material() ledgers exactly balanced through ordinary upkeep and through a starvation event", () => {
    const state = create(4, "scatter");
    const field = createChemicalField(4);
    state.rate = 0;
    // Force a mix: some circles will starve, some won't.
    state.circles.forEach((c, i) => { c.energy = i % 2 === 0 ? 0.1 : 50; });
    state.initialEnergy = energy(state);
    state.initialMaterial = material(state);

    for (let i = 0; i < 5; i++) applyUpkeep(state, field);

    const d = diagnostics(state);
    expect(d.energyError).toBeCloseTo(0, 6);
    expect(d.materialError).toBeCloseTo(0, 6);
  });
});

describe("natural limits: division (the reward side)", () => {
  it("a circle below DIVISION_THRESHOLD never divides", () => {
    const state = create(5, "cluster");
    const field = createChemicalField(5);
    state.circles.forEach((c) => { c.energy = DIVISION_THRESHOLD - 0.01; });
    const countBefore = state.circles.length;
    attemptDivision(state, field);
    expect(state.circles.length).toBe(countBefore);
    expect(field.divided).toBe(0);
  });

  it("a circle at or above DIVISION_THRESHOLD with an empty neighboring cell buds off a child, splitting energy and reserve exactly in half", () => {
    const state = create(6, "scatter"); // scattered, isolated circles -- guarantees empty neighbor cells
    const field = createChemicalField(6);
    const c = state.circles[0]!;
    c.energy = 20;
    c.reserve = 7;
    c.graph = emptyGraph(); // isolate the energy/reserve split from chord inheritance, covered separately below
    const energyBefore = c.energy, reserveBefore = c.reserve, countBefore = state.circles.length;

    attemptDivision(state, field);

    expect(state.circles.length).toBe(countBefore + 1);
    const child = state.circles[state.circles.length - 1]!;
    expect(c.energy + child.energy).toBeCloseTo(energyBefore, 6);
    expect(c.reserve + child.reserve).toBe(reserveBefore);
    expect(child.energy).toBeCloseTo(energyBefore / 2, 6);
    expect(edgeCount(child.graph)).toBe(0); // parent had no chord to hand down
    expect(child.integrity).toBe(MAX_INTEGRITY);
    expect(field.divided).toBe(1);
    expect(state.counts.grow).toBeGreaterThan(0);
  });

  it("CHORD INHERITANCE: a parent holding a receptor chord hands it to the child, losing it itself -- the chord moves, it is not copied", () => {
    const state = create(12, "scatter");
    const field = createChemicalField(12);
    const c = state.circles[0]!;
    c.energy = 20;
    c.reserve = 7;
    c.graph = emptyGraph();
    const [a, b] = RECEPTOR_PAIRS[1]!; // nitrogen's receptor chord
    setEdge(c.graph, a, b, true);
    expect(edgeCount(c.graph)).toBe(1);

    attemptDivision(state, field);

    const child = state.circles[state.circles.length - 1]!;
    expect(hasEdge(child.graph, a, b)).toBe(true);
    expect(edgeCount(child.graph)).toBe(1);
    expect(edgeCount(c.graph)).toBe(0); // parent gave it up, did not keep a copy
  });

  it("CHORD INHERITANCE: a parent holding only a non-receptor chord hands that one down instead of none", () => {
    const state = create(13, "scatter");
    const field = createChemicalField(13);
    const c = state.circles[0]!;
    c.energy = 20;
    c.reserve = 7;
    c.graph = emptyGraph();
    setEdge(c.graph, 1, 2, true); // adjacent sites, not one of the three receptor pairs
    expect(RECEPTOR_PAIRS.some(([x, y]) => (x === 1 && y === 2) || (x === 2 && y === 1))).toBe(false);

    attemptDivision(state, field);

    const child = state.circles[state.circles.length - 1]!;
    expect(hasEdge(child.graph, 1, 2)).toBe(true);
    expect(edgeCount(child.graph)).toBe(1);
    expect(edgeCount(c.graph)).toBe(0);
  });

  it("CHORD INHERITANCE: keeps model.ts's own material() ledger exactly closed even when a chord is handed down", () => {
    const state = create(14, "scatter");
    const field = createChemicalField(14);
    state.rate = 0;
    const c = state.circles[0]!;
    c.energy = 30;
    c.reserve = 9;
    c.graph = emptyGraph();
    const [a, b] = RECEPTOR_PAIRS[0]!;
    setEdge(c.graph, a, b, true);
    state.initialEnergy = energy(state);
    state.initialMaterial = material(state);

    attemptDivision(state, field);

    const d = diagnostics(state);
    expect(d.energyError).toBeCloseTo(0, 6);
    expect(d.materialError).toBeCloseTo(0, 6);
  });

  it("guarantees the child at least 1 reserve when the parent has any to give, rather than rounding it away to 0 -- found by checking whether children ever divide again (docs/ARCHITECTURE.md): a reserve-0 child can never grow any chord, by model.ts's own grow rule", () => {
    const state = create(10, "scatter");
    const field = createChemicalField(10);
    const c = state.circles[0]!;
    c.energy = 20;
    c.reserve = 1; // plain floor(1/2) would round to 0, permanently locking the child out
    const reserveBefore = c.reserve;

    attemptDivision(state, field);

    const child = state.circles[state.circles.length - 1]!;
    expect(child.reserve).toBe(1);
    expect(c.reserve).toBe(reserveBefore - 1); // paid for by the parent, not fabricated
  });

  it("a parent with 0 reserve of its own has nothing to give: the child is still born, just with the same real reserve=0 limitation, not manufactured from nowhere", () => {
    const state = create(11, "scatter");
    const field = createChemicalField(11);
    const c = state.circles[0]!;
    c.energy = 20;
    c.reserve = 0;

    attemptDivision(state, field);

    const child = state.circles[state.circles.length - 1]!;
    expect(child.reserve).toBe(0);
    expect(c.reserve).toBe(0);
  });

  it("never divides onto an occupied cell: a circle fully surrounded by neighbors keeps its surplus instead", () => {
    const state = create(7, "cluster"); // cluster mode: center circle has all 6 neighbors occupied
    const field = createChemicalField(7);
    const center = state.circles.find((c) => c.q === 0 && c.r === 0)!;
    center.energy = 50;
    const countBefore = state.circles.length;
    const energyBefore = center.energy;
    attemptDivision(state, field);
    expect(state.circles.length).toBe(countBefore);
    expect(center.energy).toBe(energyBefore); // kept its surplus, did not split it away for nothing
    expect(field.divided).toBe(0);
  });

  it("logs a division event under the existing 'grow' rule, distinct from field.starved", () => {
    const state = create(8, "scatter");
    const field = createChemicalField(8);
    const c = state.circles[0]!;
    c.energy = 30;
    attemptDivision(state, field);
    const lastEvent = state.events[state.events.length - 1]!;
    expect(lastEvent.rule).toBe("grow");
    expect(lastEvent.text).toContain("divided");
    expect(field.starved).toBe(0);
  });

  it("keeps model.ts's own real energy() AND material() ledgers exactly balanced through a division", () => {
    const state = create(9, "scatter");
    const field = createChemicalField(9);
    state.rate = 0;
    state.circles.forEach((c) => { c.energy = 30; c.reserve = 9; });
    state.initialEnergy = energy(state);
    state.initialMaterial = material(state);

    attemptDivision(state, field);

    const d = diagnostics(state);
    expect(d.energyError).toBeCloseTo(0, 6);
    expect(d.materialError).toBeCloseTo(0, 6);
  });
});
