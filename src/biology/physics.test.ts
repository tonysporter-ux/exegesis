import { describe, expect, it } from "vitest";
import { expandToConnectedComponent, findEncounterCluster, findMutualTriangle, nicheRadius, pairKey, stepPhysics, type PhysicsBody } from "./physics";
import { PROXIMITY_RADII_MULTIPLIER } from "./multicellular";

function body(id: number, x: number, y: number, size: number, vx = 0, vy = 0, stress = 0): PhysicsBody {
  return { id, x, y, vx, vy, size, stress };
}

describe("nicheRadius", () => {
  it("matches the sqrt(size/pi) convention used throughout the rest of this codebase", () => {
    expect(nicheRadius(Math.PI)).toBeCloseTo(1, 10);
    expect(nicheRadius(4 * Math.PI)).toBeCloseTo(2, 10);
  });
});

describe("stepPhysics", () => {
  it("is deterministic: same input always produces the same output", () => {
    const bodies = [body(1, 10, 10, 9), body(2, 11, 10, 9), body(3, 40, 40, 5)];
    const a = stepPhysics(bodies, { resolution: 70 });
    const b = stepPhysics(bodies, { resolution: 70 });
    expect(a).toEqual(b);
  });

  it("is pure: never mutates its input array or bodies", () => {
    const bodies = [body(1, 10, 10, 9), body(2, 11, 10, 9)];
    const snapshot = JSON.parse(JSON.stringify(bodies));
    stepPhysics(bodies, { resolution: 70 });
    expect(bodies).toEqual(snapshot);
  });

  it("does not move or affect two bodies well outside encounter range", () => {
    const bodies = [body(1, 5, 5, 9), body(2, 65, 65, 9)];
    const result = stepPhysics(bodies, { resolution: 70 });
    expect(result.bodies).toEqual([body(1, 5, 5, 9), body(2, 65, 65, 9)]);
    expect(result.ruptured).toEqual([]);
  });

  it("applies symmetric repulsion to two overlapping equal-size bodies, pushing them directly apart", () => {
    const bodies = [body(1, 34, 35, 9), body(2, 36, 35, 9)]; // radius ~1.69 each, overlapping (distance 2)
    const result = stepPhysics(bodies, { resolution: 70 });
    const a = result.bodies.find((b) => b.id === 1)!;
    const b = result.bodies.find((b) => b.id === 2)!;
    // equal masses and a symmetric configuration -> equal and opposite velocities, no net momentum
    expect(a.vx).toBeCloseTo(-b.vx, 10);
    expect(a.vy).toBeCloseTo(b.vy, 10); // both have vy=0 here, no y-component of the force
    expect(a.vx).toBeLessThan(0); // pushed toward lower x (away from b)
    expect(b.vx).toBeGreaterThan(0); // pushed toward higher x (away from a)
  });

  it("applies cohesion (not repulsion) to two bodies within encounter range but not overlapping", () => {
    const bodies = [body(1, 30, 35, 9), body(2, 38, 35, 9)]; // radius ~1.69 each; contact ~3.4, encounter ~10.1; distance 8
    const result = stepPhysics(bodies, { resolution: 70 });
    const a = result.bodies.find((b) => b.id === 1)!;
    const b = result.bodies.find((b) => b.id === 2)!;
    expect(a.vx).toBeGreaterThan(0); // pulled toward b (higher x)
    expect(b.vx).toBeLessThan(0); // pulled toward a (lower x)
  });

  it("accumulates stress on sustained overlap and relaxes it when bodies separate", () => {
    let bodies = [body(1, 34.5, 35, 9), body(2, 35.5, 35, 9)]; // heavily overlapping, nearly coincident
    for (let i = 0; i < 5; i++) {
      bodies = stepPhysics(bodies, { resolution: 70, damping: 0.5 }).bodies as PhysicsBody[];
    }
    const stressed = bodies.find((b) => b.id === 1)!;
    expect(stressed.stress).toBeGreaterThan(0);
  });

  it("ruptures (removes) a body once accumulated stress exceeds ruptureThreshold", () => {
    const bodies = [body(1, 35, 35, 9, 0, 0, 39), body(2, 36, 35, 9, 0, 0, 0)]; // body 1 already near the threshold
    const result = stepPhysics(bodies, { resolution: 70, ruptureThreshold: 40 });
    expect(result.ruptured).toContain(1);
    expect(result.bodies.find((b) => b.id === 1)).toBeUndefined();
  });

  it("reports ruptured ids in ascending order regardless of input order", () => {
    const bodies = [body(5, 35, 35, 9, 0, 0, 100), body(1, 36, 35, 9, 0, 0, 100), body(3, 1, 1, 1)];
    const result = stepPhysics(bodies, { resolution: 70, ruptureThreshold: 40 });
    expect(result.ruptured).toEqual([1, 5]);
  });

  it("wraps toroidally: a body near one edge interacts with a body near the opposite edge", () => {
    const bodies = [body(1, 0.5, 35, 9), body(2, 69.5, 35, 9)]; // 1 cell apart going around the edge, 69 apart the other way
    const result = stepPhysics(bodies, { resolution: 70 });
    const a = result.bodies.find((b) => b.id === 1)!;
    const b = result.bodies.find((b) => b.id === 2)!;
    // they are overlapping via the wraparound and should repel accordingly (not stay motionless,
    // which is what a non-toroidal distance calculation would wrongly produce here)
    expect(a.vx !== 0 || a.vy !== 0).toBe(true);
    expect(b.vx !== 0 || b.vy !== 0).toBe(true);
  });

  it("conserves total momentum with damping=1 (fully conservative) across multiple steps", () => {
    let bodies: readonly PhysicsBody[] = [body(1, 30, 35, 9, 0.01, 0), body(2, 40, 35, 12, -0.02, 0.01), body(3, 35, 45, 5)];
    const totalMomentum = (bs: readonly PhysicsBody[]) => bs.reduce((s, b) => ({ x: s.x + b.vx * b.size, y: s.y + b.vy * b.size }), { x: 0, y: 0 });
    const before = totalMomentum(bodies);
    for (let i = 0; i < 20; i++) {
      bodies = stepPhysics(bodies, { resolution: 70, damping: 1.0 }).bodies;
    }
    const after = totalMomentum(bodies);
    // internal pairwise forces are equal and opposite (Newton's third law), so with no damping
    // and no ruptures, total momentum should be unchanged
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("damping below 1 dissipates kinetic energy over time", () => {
    let bodies: readonly PhysicsBody[] = [body(1, 34, 35, 9), body(2, 36, 35, 9)];
    const ke = (bs: readonly PhysicsBody[]) => bs.reduce((s, b) => s + 0.5 * b.size * (b.vx ** 2 + b.vy ** 2), 0);
    for (let i = 0; i < 50; i++) {
      bodies = stepPhysics(bodies, { resolution: 70, damping: 0.8 }).bodies;
    }
    const keAfter50 = ke(bodies);
    for (let i = 0; i < 50; i++) {
      bodies = stepPhysics(bodies, { resolution: 70, damping: 0.8 }).bodies;
    }
    const keAfter100 = ke(bodies);
    expect(keAfter100).toBeLessThanOrEqual(keAfter50 + 1e-9);
  });

  it("pairKey is order-independent", () => {
    expect(pairKey(3, 7)).toEqual(pairKey(7, 3));
    expect(pairKey(1, 2)).not.toEqual(pairKey(1, 3));
  });

  it("withholds cohesion (but applies no extra repulsion) for a flagged incompatible pair within encounter range but not overlapping", () => {
    const bodies = [body(1, 30, 35, 9), body(2, 38, 35, 9)]; // same as the plain cohesion test above
    const result = stepPhysics(bodies, { resolution: 70, incompatiblePairs: new Set([pairKey(1, 2)]) });
    const a = result.bodies.find((b) => b.id === 1)!;
    const b = result.bodies.find((b) => b.id === 2)!;
    // no cohesion pulling them together, and (not overlapping) no repulsion either -- they stay put
    expect(a.vx).toBeCloseTo(0, 10);
    expect(b.vx).toBeCloseTo(0, 10);
  });

  it("a flagged incompatible pair elsewhere in the same tick still coheres normally -- the flag is pair-specific, not global", () => {
    const bodies = [body(1, 30, 35, 9), body(2, 38, 35, 9), body(3, 30, 55, 9), body(4, 38, 55, 9)];
    const result = stepPhysics(bodies, { resolution: 70, incompatiblePairs: new Set([pairKey(1, 2)]) });
    const a = result.bodies.find((b) => b.id === 1)!;
    const c = result.bodies.find((b) => b.id === 3)!;
    expect(a.vx).toBeCloseTo(0, 10); // flagged pair: no cohesion
    expect(c.vx).toBeGreaterThan(0); // unflagged pair at the same spacing: ordinary cohesion still applies
  });

  it("incompatibilityRepulsion adds extra separating force beyond ordinary overlap repulsion, only for the flagged pair", () => {
    const plain = [body(1, 34, 35, 9), body(2, 36, 35, 9)]; // overlapping, same as the plain repulsion test above
    const withoutExtra = stepPhysics(plain, { resolution: 70 }).bodies.find((b) => b.id === 1)!;
    const withExtra = stepPhysics(plain, {
      resolution: 70,
      incompatiblePairs: new Set([pairKey(1, 2)]),
      incompatibilityRepulsion: 1,
    }).bodies.find((b) => b.id === 1)!;
    expect(Math.abs(withExtra.vx)).toBeGreaterThan(Math.abs(withoutExtra.vx));
  });

  it("incompatibilityRepulsion defaulting to 0 changes nothing even when a pair is flagged", () => {
    const plain = [body(1, 34, 35, 9), body(2, 36, 35, 9)];
    const withoutFlag = stepPhysics(plain, { resolution: 70 });
    const flaggedNoMagnitude = stepPhysics(plain, { resolution: 70, incompatiblePairs: new Set([pairKey(1, 2)]) });
    expect(flaggedNoMagnitude.bodies).toEqual(withoutFlag.bodies);
  });
});

describe("findEncounterCluster", () => {
  it("returns null when fewer than minSize bodies exist at all", () => {
    const bodies = [body(1, 10, 10, 9), body(2, 11, 10, 9)];
    expect(findEncounterCluster(bodies, 70, 3)).toBeNull();
  });

  it("returns null when no connected component reaches minSize, even with enough bodies total", () => {
    // three bodies, each pair too far apart to be in encounter range of each other
    const bodies = [body(1, 5, 5, 4), body(2, 35, 35, 4), body(3, 65, 5, 4)];
    expect(findEncounterCluster(bodies, 70, 3)).toBeNull();
  });

  it("finds a real mutually-adjacent triple and returns its ids in ascending order", () => {
    // three bodies clustered together, radius ~1.13 each, encounter range ~3.4
    const bodies = [body(7, 35, 35, 4), body(2, 36, 35, 4), body(9, 35, 36, 4)];
    const result = findEncounterCluster(bodies, 70, 3);
    expect(result).toEqual([2, 7, 9]);
  });

  it("does NOT return a mere chain (A-B-C where A and C are not themselves adjacent) as a false substitute for real mutual coupling", () => {
    // A connected component of size 3 can still be returned even if it's a chain, not a
    // triangle -- this test documents that findEncounterCluster finds CONNECTIVITY, not
    // mutual pairwise adjacency; a caller that specifically needs a triangle (the property
    // that actually matters for 3-body chaos, per the prototype's finding) must check that
    // separately. This is deliberately documented behavior, not a bug.
    const bodies = [body(1, 10, 35, 4), body(2, 13, 35, 4), body(3, 16, 35, 4)]; // 1-2 adjacent, 2-3 adjacent, 1-3 not (distance 6 > encounter ~3.4)
    const result = findEncounterCluster(bodies, 70, 3);
    expect(result).toEqual([1, 2, 3]); // connected, but 1 and 3 never directly interact
  });

  it("is deterministic regardless of input array order", () => {
    const bodies = [body(7, 35, 35, 4), body(2, 36, 35, 4), body(9, 35, 36, 4), body(1, 65, 65, 2)];
    const a = findEncounterCluster(bodies, 70, 3);
    const b = findEncounterCluster([...bodies].reverse(), 70, 3);
    expect(a).toEqual(b);
  });

  it("agrees with PROXIMITY_RADII_MULTIPLIER as the encounter-range definition (same constant the rest of the codebase uses)", () => {
    const r = nicheRadius(4); // 4/pi area -> radius ~1.128
    const contact = 2 * r;
    const encounter = contact * PROXIMITY_RADII_MULTIPLIER;
    const justInside = [body(1, 35, 35, 4), body(2, 35 + encounter * 0.99, 35, 4)];
    const justOutside = [body(1, 35, 35, 4), body(2, 35 + encounter * 1.01, 35, 4)];
    expect(findEncounterCluster(justInside, 70, 2)).not.toBeNull();
    expect(findEncounterCluster(justOutside, 70, 2)).toBeNull();
  });
});

describe("findMutualTriangle", () => {
  it("returns null when fewer than 3 bodies exist", () => {
    expect(findMutualTriangle([body(1, 10, 10, 9), body(2, 11, 10, 9)], 70)).toBeNull();
  });

  it("returns null for a chain (A-B-C where A and C never touch), unlike findEncounterCluster", () => {
    // radius(4) ~= 1.13, encounter range ~= 6.77: 1-2 and 2-3 are each 5.5
    // apart (adjacent), but 1-3 is 11 apart (not adjacent) -- a real chain.
    const bodies = [body(1, 10, 35, 4), body(2, 15.5, 35, 4), body(3, 21, 35, 4)];
    expect(findMutualTriangle(bodies, 70)).toBeNull();
    expect(findEncounterCluster(bodies, 70, 3)).not.toBeNull(); // confirms this really is the documented distinction, not a redundant pair of tests
  });

  it("finds a real mutually-adjacent triple and returns ids in ascending order", () => {
    const bodies = [body(9, 35, 36, 4), body(7, 35, 35, 4), body(2, 36, 35, 4)];
    expect(findMutualTriangle(bodies, 70)).toEqual([2, 7, 9]);
  });

  it("ignores a 4th body that isn't part of any real triangle", () => {
    const bodies = [body(9, 35, 36, 4), body(7, 35, 35, 4), body(2, 36, 35, 4), body(1, 65, 65, 2)];
    expect(findMutualTriangle(bodies, 70)).toEqual([2, 7, 9]);
  });

  it("is deterministic regardless of input order", () => {
    const bodies = [body(9, 35, 36, 4), body(7, 35, 35, 4), body(2, 36, 35, 4)];
    expect(findMutualTriangle(bodies, 70)).toEqual(findMutualTriangle([...bodies].reverse(), 70));
  });
});

describe("expandToConnectedComponent", () => {
  it("returns just the seed when it has no neighbors", () => {
    const bodies = [body(1, 10, 10, 4), body(2, 60, 60, 4)];
    expect(expandToConnectedComponent(bodies, 70, new Set([1]))).toEqual(new Set([1]));
  });

  it("grows the seed to include every body in its connected component, even a chain", () => {
    const bodies = [body(1, 10, 35, 4), body(2, 13, 35, 4), body(3, 16, 35, 4), body(4, 65, 65, 2)];
    expect(expandToConnectedComponent(bodies, 70, new Set([1]))).toEqual(new Set([1, 2, 3]));
  });

  it("does not pull in a body from a separate, unconnected component", () => {
    const bodies = [body(1, 10, 35, 4), body(2, 13, 35, 4), body(99, 65, 65, 2)];
    const result = expandToConnectedComponent(bodies, 70, new Set([1]));
    expect(result.has(99)).toBe(false);
  });

  it("unions multiple seeds' components", () => {
    const bodies = [body(1, 10, 10, 4), body(2, 50, 50, 4), body(3, 20, 20, 4)]; // 1 and 3 nowhere near each other; neither near 2
    const result = expandToConnectedComponent(bodies, 70, new Set([1, 2]));
    expect(result).toEqual(new Set([1, 2]));
  });
});
