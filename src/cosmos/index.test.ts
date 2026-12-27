import { describe, expect, it } from "vitest";
import {
  canopyLight,
  circularOrbitVelocity,
  createCircularOrbit,
  distanceBetween,
  insolationAt,
  orbitalPeriod,
  stepOrbits,
  subSolarLongitude,
  type CelestialBody,
} from "./index";

function star(mass = 10000): CelestialBody {
  return { id: 0, mass, x: 0, y: 0, vx: 0, vy: 0 };
}

describe("stepOrbits", () => {
  it("is deterministic: same input always produces the same output", () => {
    const bodies = [star(), { id: 1, mass: 1, x: 50, y: 0, vx: 0, vy: 10 }];
    const a = stepOrbits(bodies);
    const b = stepOrbits(bodies);
    expect(a).toEqual(b);
  });

  it("is pure: never mutates its input array or bodies", () => {
    const bodies = [star(), { id: 1, mass: 1, x: 50, y: 0, vx: 0, vy: 10 }];
    const snapshot = JSON.parse(JSON.stringify(bodies));
    stepOrbits(bodies);
    expect(bodies).toEqual(snapshot);
  });

  it("conserves total momentum (no external force, pairwise forces are equal and opposite)", () => {
    let bodies: readonly CelestialBody[] = [
      star(),
      { id: 1, mass: 1, x: 50, y: 0, vx: 0, vy: 14.1 },
      { id: 2, mass: 2, x: -80, y: 20, vx: 1, vy: -10 },
    ];
    const momentum = (bs: readonly CelestialBody[]) => bs.reduce((s, b) => ({ x: s.x + b.vx * b.mass, y: s.y + b.vy * b.mass }), { x: 0, y: 0 });
    const before = momentum(bodies);
    for (let i = 0; i < 50; i++) bodies = stepOrbits(bodies, { dt: 0.1 });
    const after = momentum(bodies);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("does not blow up (produces finite positions) when two bodies pass very close together", () => {
    const bodies = [
      { id: 1, mass: 5, x: -0.01, y: 0, vx: 0, vy: 1 },
      { id: 2, mass: 5, x: 0.01, y: 0, vx: 0, vy: -1 },
    ];
    let b: readonly CelestialBody[] = bodies;
    for (let i = 0; i < 20; i++) b = stepOrbits(b, { dt: 0.05 });
    for (const body of b) {
      expect(Number.isFinite(body.x)).toBe(true);
      expect(Number.isFinite(body.y)).toBe(true);
    }
  });

  it("a circular orbit started with createCircularOrbit's velocity stays close to its starting radius over one full period", () => {
    const s = star();
    const distance = 60;
    const planet = createCircularOrbit({ id: 1, mass: 1, central: s, distance, angleRadians: 0 });
    const period = orbitalPeriod(s.mass, distance);
    const dt = period / 2000;
    let bodies: readonly CelestialBody[] = [s, planet];
    let maxDeviation = 0;
    const steps = 2000;
    for (let i = 0; i < steps; i++) {
      bodies = stepOrbits(bodies, { dt });
      const dist = distanceBetween(bodies[0]!, bodies[1]!);
      maxDeviation = Math.max(maxDeviation, Math.abs(dist - distance) / distance);
    }
    // Numerical integration error, not zero -- but a genuinely circular
    // orbit should stay within a few percent of its starting radius
    // over exactly one period, not spiral in or fly out.
    expect(maxDeviation).toBeLessThan(0.05);
    // And it should have returned close to its starting angle (roughly
    // back where it started after one full period).
    const final = bodies[1]!;
    expect(Math.hypot(final.x - planet.x, final.y - planet.y)).toBeLessThan(distance * 0.1);
  });

  it("a second planet genuinely perturbs the first's orbit -- confirmed directly, not assumed", () => {
    const s = star();
    const distance = 60;
    const planetAlone = createCircularOrbit({ id: 1, mass: 1, central: s, distance, angleRadians: 0 });
    const period = orbitalPeriod(s.mass, distance);
    const dt = period / 2000;

    // Isolated two-body baseline.
    let isolated: readonly CelestialBody[] = [s, planetAlone];
    for (let i = 0; i < 2000; i++) isolated = stepOrbits(isolated, { dt });

    // Same planet, but with a second, much heavier planet added on a
    // closer orbit -- a real gravitational perturber, not a prop.
    const heavyPerturber = createCircularOrbit({ id: 2, mass: 400, central: s, distance: 20, angleRadians: Math.PI / 3 });
    let perturbed: readonly CelestialBody[] = [s, { ...planetAlone }, heavyPerturber];
    for (let i = 0; i < 2000; i++) perturbed = stepOrbits(perturbed, { dt });

    const isolatedFinal = isolated.find((b) => b.id === 1)!;
    const perturbedFinal = perturbed.find((b) => b.id === 1)!;
    const divergence = Math.hypot(isolatedFinal.x - perturbedFinal.x, isolatedFinal.y - perturbedFinal.y);
    expect(divergence).toBeGreaterThan(distance * 0.05);
  });
});

describe("circularOrbitVelocity / orbitalPeriod", () => {
  it("a larger central mass requires a higher circular velocity at the same distance", () => {
    expect(circularOrbitVelocity(20000, 50)).toBeGreaterThan(circularOrbitVelocity(10000, 50));
  });

  it("a farther orbit has a longer period (Kepler's third law)", () => {
    expect(orbitalPeriod(10000, 100)).toBeGreaterThan(orbitalPeriod(10000, 50));
  });
});

describe("createCircularOrbit", () => {
  it("places the body at the requested distance and angle from the central body", () => {
    const s = star();
    const planet = createCircularOrbit({ id: 1, mass: 1, central: s, distance: 40, angleRadians: Math.PI / 2 });
    expect(planet.x).toBeCloseTo(0, 9);
    expect(planet.y).toBeCloseTo(40, 9);
  });

  it("retrograde (direction: -1) produces the opposite velocity of prograde at the same position", () => {
    const s = star();
    const prograde = createCircularOrbit({ id: 1, mass: 1, central: s, distance: 40, angleRadians: 0 });
    const retrograde = createCircularOrbit({ id: 1, mass: 1, central: s, distance: 40, angleRadians: 0, direction: -1 });
    expect(retrograde.vx).toBeCloseTo(-prograde.vx, 9);
    expect(retrograde.vy).toBeCloseTo(-prograde.vy, 9);
  });
});

describe("subSolarLongitude", () => {
  it("starts at 0 on tick 0 and wraps back to 0 after a full rotation period", () => {
    expect(subSolarLongitude(0, 100, 70)).toBeCloseTo(0, 9);
    expect(subSolarLongitude(100, 100, 70)).toBeCloseTo(0, 9);
  });

  it("is at the midpoint of the field at half a rotation period", () => {
    expect(subSolarLongitude(50, 100, 70)).toBeCloseTo(35, 9);
  });
});

describe("insolationAt", () => {
  const baseOptions = { resolution: 70, rotationPeriodTicks: 100, tick: 0, distanceToStar: 60, referenceDistance: 60 };

  it("is at its maximum exactly at the sub-solar longitude", () => {
    const subSolar = subSolarLongitude(0, 100, 70);
    expect(insolationAt(subSolar, 0, baseOptions)).toBeCloseTo(1, 9);
  });

  it("falls to the night floor at the antipodal longitude", () => {
    const subSolar = subSolarLongitude(0, 100, 70);
    const antipode = (subSolar + 35) % 70;
    expect(insolationAt(antipode, 0, baseOptions)).toBeCloseTo(0, 9);
  });

  it("defaults nightFloor to 0 but respects a nonzero one", () => {
    const subSolar = subSolarLongitude(0, 100, 70);
    const antipode = (subSolar + 35) % 70;
    expect(insolationAt(antipode, 0, { ...baseOptions, nightFloor: 0.1 })).toBeCloseTo(0.1, 9);
  });

  it("scales with the inverse square of distanceToStar", () => {
    const subSolar = subSolarLongitude(0, 100, 70);
    const near = insolationAt(subSolar, 0, { ...baseOptions, distanceToStar: 60, referenceDistance: 60 });
    const far = insolationAt(subSolar, 0, { ...baseOptions, distanceToStar: 120, referenceDistance: 60 });
    expect(near / far).toBeCloseTo(4, 6); // doubling distance quarters intensity
  });

  it("wraps toroidally: longitude 0 and longitude resolution give the same value", () => {
    const a = insolationAt(0, 0, { ...baseOptions, tick: 17 });
    const b = insolationAt(70, 0, { ...baseOptions, tick: 17 });
    expect(a).toBeCloseTo(b, 9);
  });

  it("ignores y entirely when axialTiltRadians is omitted (exact prior behavior preserved)", () => {
    const a = insolationAt(10, 0, baseOptions);
    const b = insolationAt(10, 69, baseOptions);
    expect(a).toBeCloseTo(b, 9);
  });

  it("models seasonal latitude differences when axialTiltRadians is non-zero", () => {
    const tilt = 0.41; // ~23.5 deg
    const subSolar = subSolarLongitude(0, 100, 70);
    const northSummerNorth = insolationAt(subSolar, 58, {
      ...baseOptions,
      axialTiltRadians: tilt,
      orbitalPhaseRadians: Math.PI / 2,
    });
    const northSummerSouth = insolationAt(subSolar, 11, {
      ...baseOptions,
      axialTiltRadians: tilt,
      orbitalPhaseRadians: Math.PI / 2,
    });
    const northWinterNorth = insolationAt(subSolar, 58, {
      ...baseOptions,
      axialTiltRadians: tilt,
      orbitalPhaseRadians: (3 * Math.PI) / 2,
    });
    expect(northSummerNorth).toBeGreaterThan(northSummerSouth);
    expect(northSummerNorth).toBeGreaterThan(northWinterNorth);
  });
});

describe("canopyLight", () => {
  it("attenuates sky irradiance exponentially with leaf area index", () => {
    expect(canopyLight(1.0, 0)).toBeCloseTo(1.0, 9);
    expect(canopyLight(1.0, 2.0, 0.5)).toBeCloseTo(Math.exp(-1.0), 9);
    expect(canopyLight(0.8, 4.0)).toBeLessThan(canopyLight(0.8, 1.0));
  });
});
