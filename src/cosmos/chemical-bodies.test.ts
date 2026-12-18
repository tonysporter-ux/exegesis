import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import { generateOriginField, deriveWorldParams } from "@ias/index";
import {
  bodyRadius,
  mergeChemicalBodies,
  stepChemicalSystem,
  DEFAULT_RADIUS_SCALE,
  type ChemicalBody,
} from "./chemical-bodies";

const RESOLUTION = 20;

function chemicalBodyFor(id: number, seed: number, mass: number, x: number, y: number, vx = 0, vy = 0): ChemicalBody {
  const field = generateOriginField({ world: { rootSeed: seed }, rng: createRng(seed), resolution: RESOLUTION, steps: 400 });
  const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
  return { id, mass, x, y, vx, vy, chemistry: { channels: field.channels, paramsA, paramsB, mass } };
}

describe("bodyRadius", () => {
  it("is monotonically increasing in mass", () => {
    expect(bodyRadius(100)).toBeGreaterThan(bodyRadius(10));
    expect(bodyRadius(1000)).toBeGreaterThan(bodyRadius(100));
  });

  it("matches radiusScale * mass^(1/3) exactly", () => {
    expect(bodyRadius(27, 2)).toBeCloseTo(2 * 3, 9); // 27^(1/3) = 3
  });

  it("uses DEFAULT_RADIUS_SCALE when none is given", () => {
    expect(bodyRadius(27)).toBeCloseTo(DEFAULT_RADIUS_SCALE * 3, 9);
  });
});

describe("mergeChemicalBodies", () => {
  it("conserves mass (adds the two)", () => {
    const a = chemicalBodyFor(1, 11, 100, 0, 0, 1, 0);
    const b = chemicalBodyFor(2, 29, 50, 5, 0, -1, 0);
    const merged = mergeChemicalBodies(a, b, { resolution: RESOLUTION, chemistryMergeSteps: 30 });
    expect(merged.mass).toBe(150);
  });

  it("conserves momentum (mass-weighted velocity average, not a straight average)", () => {
    const a = chemicalBodyFor(1, 11, 100, 0, 0, 2, 0);
    const b = chemicalBodyFor(2, 29, 50, 5, 0, -1, 0);
    const merged = mergeChemicalBodies(a, b, { resolution: RESOLUTION, chemistryMergeSteps: 30 });
    // (100*2 + 50*-1) / 150 = 1.0, not the straight average 0.5
    expect(merged.vx).toBeCloseTo(1.0, 9);
    expect(merged.vx).not.toBeCloseTo(0.5, 6);
  });

  it("position is the mass-weighted center, not the midpoint", () => {
    const a = chemicalBodyFor(1, 11, 300, 0, 0);
    const b = chemicalBodyFor(2, 29, 100, 8, 0);
    const merged = mergeChemicalBodies(a, b, { resolution: RESOLUTION, chemistryMergeSteps: 30 });
    // (300*0 + 100*8) / 400 = 2.0, not the midpoint 4.0
    expect(merged.x).toBeCloseTo(2.0, 9);
    expect(merged.x).not.toBeCloseTo(4.0, 6);
  });

  it("keeps the heavier parent's id, ties toward the first argument", () => {
    const heavier = chemicalBodyFor(1, 11, 300, 0, 0);
    const lighter = chemicalBodyFor(2, 29, 50, 0, 0);
    expect(mergeChemicalBodies(heavier, lighter, { resolution: RESOLUTION, chemistryMergeSteps: 10 }).id).toBe(1);
    expect(mergeChemicalBodies(lighter, heavier, { resolution: RESOLUTION, chemistryMergeSteps: 10 }).id).toBe(1);
    const equalA = chemicalBodyFor(5, 11, 100, 0, 0);
    const equalB = chemicalBodyFor(6, 29, 100, 0, 0);
    expect(mergeChemicalBodies(equalA, equalB, { resolution: RESOLUTION, chemistryMergeSteps: 10 }).id).toBe(5);
  });

  it("the merged chemistry's own mass tag matches the combined mass", () => {
    const a = chemicalBodyFor(1, 11, 100, 0, 0);
    const b = chemicalBodyFor(2, 29, 50, 0, 0);
    const merged = mergeChemicalBodies(a, b, { resolution: RESOLUTION, chemistryMergeSteps: 30 });
    expect(merged.chemistry.mass).toBe(150);
  });

  it("produces finite chemistry values after a real re-simulation", () => {
    const a = chemicalBodyFor(1, 11, 100, 0, 0);
    const b = chemicalBodyFor(2, 29, 50, 0, 0);
    const merged = mergeChemicalBodies(a, b, { resolution: RESOLUTION, chemistryMergeSteps: 200 });
    for (const arr of Object.values(merged.chemistry.channels)) {
      for (const v of arr) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe("stepChemicalSystem", () => {
  const orbitOptions = { g: 1, dt: 1 };

  it("leaves two distant bodies unmerged", () => {
    const bodies: ChemicalBody[] = [
      chemicalBodyFor(1, 11, 100, 0, 0, 0, 0),
      chemicalBodyFor(2, 29, 50, 500, 0, 0, 0),
    ];
    const result = stepChemicalSystem(bodies, orbitOptions, { resolution: RESOLUTION, chemistryMergeSteps: 10 });
    expect(result.length).toBe(2);
  });

  it("merges two bodies placed within contact distance into one, with the combined mass", () => {
    const a = chemicalBodyFor(1, 11, 100, 0, 0, 0, 0);
    const b = chemicalBodyFor(2, 29, 50, 0, 0);
    // Place them exactly on top of each other -- guaranteed well within
    // any positive contact radius, so this isn't sensitive to the
    // exact bodyRadius scaling constant.
    const bodies: ChemicalBody[] = [a, { ...b, x: 0, y: 0 }];
    const result = stepChemicalSystem(bodies, orbitOptions, { resolution: RESOLUTION, chemistryMergeSteps: 10 });
    expect(result.length).toBe(1);
    expect(result[0]!.mass).toBe(150);
  });

  it("is deterministic for the same inputs", () => {
    const bodies: ChemicalBody[] = [
      chemicalBodyFor(1, 11, 100, 0, 0, 0.1, 0),
      chemicalBodyFor(2, 29, 50, 3, 0, -0.1, 0),
    ];
    const r1 = stepChemicalSystem(bodies, orbitOptions, { resolution: RESOLUTION, chemistryMergeSteps: 10 });
    const r2 = stepChemicalSystem(bodies, orbitOptions, { resolution: RESOLUTION, chemistryMergeSteps: 10 });
    expect(r1).toEqual(r2);
  });

  it("does not mutate the input bodies array", () => {
    const bodies: ChemicalBody[] = [
      chemicalBodyFor(1, 11, 100, 0, 0, 0.1, 0),
      chemicalBodyFor(2, 29, 50, 0, 0),
    ];
    const before = JSON.parse(JSON.stringify(bodies.map((b) => ({ id: b.id, mass: b.mass, x: b.x, y: b.y, vx: b.vx, vy: b.vy }))));
    stepChemicalSystem(bodies, orbitOptions, { resolution: RESOLUTION, chemistryMergeSteps: 10 });
    const after = bodies.map((b) => ({ id: b.id, mass: b.mass, x: b.x, y: b.y, vx: b.vx, vy: b.vy }));
    expect(after).toEqual(before);
  });

  it("reports each real merge via onMerge, in order, with the two original bodies and the combined result", () => {
    const a = chemicalBodyFor(1, 11, 100, 0, 0);
    const b = chemicalBodyFor(2, 29, 50, 0, 0);
    const bodies: ChemicalBody[] = [a, b];
    const events: Array<{ aId: number; bId: number; combinedId: number; combinedMass: number }> = [];
    const result = stepChemicalSystem(bodies, orbitOptions, { resolution: RESOLUTION, chemistryMergeSteps: 10 }, (event) => {
      events.push({ aId: event.a.id, bId: event.b.id, combinedId: event.combined.id, combinedMass: event.combined.mass });
    });
    expect(events.length).toBe(1);
    expect(events[0]).toEqual({ aId: 1, bId: 2, combinedId: 1, combinedMass: 150 });
    expect(result.length).toBe(1);
  });

  it("does not call onMerge when nothing collides", () => {
    const bodies: ChemicalBody[] = [
      chemicalBodyFor(1, 11, 100, 0, 0),
      chemicalBodyFor(2, 29, 50, 500, 0),
    ];
    let calls = 0;
    stepChemicalSystem(bodies, orbitOptions, { resolution: RESOLUTION, chemistryMergeSteps: 10 }, () => { calls++; });
    expect(calls).toBe(0);
  });

  it("resolves a three-way simultaneous contact down to one body, lowest-id pair merged first", () => {
    const bodies: ChemicalBody[] = [
      chemicalBodyFor(1, 11, 100, 0, 0),
      chemicalBodyFor(2, 29, 50, 0, 0),
      chemicalBodyFor(3, 47, 30, 0, 0),
    ];
    const result = stepChemicalSystem(bodies, orbitOptions, { resolution: RESOLUTION, chemistryMergeSteps: 10 });
    expect(result.length).toBe(1);
    expect(result[0]!.mass).toBe(180);
  });
});
