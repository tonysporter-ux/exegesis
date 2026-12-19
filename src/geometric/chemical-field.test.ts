import { describe, expect, it } from "vitest";
import { AREA_RADIUS, cellKey, create, diagnostics, energy, material, mutate, setEdge, emptyGraph } from "./model";
import {
  AREA_RADIUS_FIELD, DIFFUSION_RATE, INITIAL_CONCENTRATION_MAX, NUM_SPECIES, RECEPTOR_PAIRS, UPTAKE_RATE,
  createChemicalField, exploitField, stepChemicalField, totalField,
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
