import { describe, expect, it } from "vitest";
import { convexHull, ringPointsForShape } from "./hull";

describe("convexHull", () => {
  it("returns the input unchanged for fewer than 3 points", () => {
    expect(convexHull([])).toEqual([]);
    expect(convexHull([{ x: 1, y: 1 }])).toEqual([{ x: 1, y: 1 }]);
    expect(convexHull([{ x: 1, y: 1 }, { x: 2, y: 2 }])).toEqual([{ x: 1, y: 1 }, { x: 2, y: 2 }]);
  });

  it("computes the correct hull for a simple square plus an interior point", () => {
    const square = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }, { x: 2, y: 2 }];
    const hull = convexHull(square);
    expect(hull.length).toBe(4);
    expect(hull).not.toContainEqual({ x: 2, y: 2 });
    for (const corner of [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }]) {
      expect(hull).toContainEqual(corner);
    }
  });

  it("drops collinear points on an edge", () => {
    const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }];
    const hull = convexHull(points);
    expect(hull).not.toContainEqual({ x: 1, y: 0 });
  });

  it("encloses every input point (no point lies outside the hull)", () => {
    const points = [
      { x: 0, y: 0 }, { x: 5, y: 1 }, { x: 3, y: 4 }, { x: 1, y: 3 }, { x: 2, y: 2 }, { x: 4, y: 0 },
    ];
    const hull = convexHull(points);
    const cross = (o: typeof points[0], a: typeof points[0], b: typeof points[0]) =>
      (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    for (const p of points) {
      // every hull edge should have p on its left (non-negative cross),
      // since convexHull returns a counterclockwise polygon
      let allLeftOrOn = true;
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i]!;
        const b = hull[(i + 1) % hull.length]!;
        if (cross(a, b, p) < -1e-9) allLeftOrOn = false;
      }
      expect(allLeftOrOn).toBe(true);
    }
  });

  it("is order-independent", () => {
    const points = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }, { x: 2, y: 1 }];
    const shuffled = [points[3]!, points[0]!, points[4]!, points[2]!, points[1]!];
    const hullA = convexHull(points).slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const hullB = convexHull(shuffled).slice().sort((a, b) => a.x - b.x || a.y - b.y);
    expect(hullA).toEqual(hullB);
  });
});

describe("ringPointsForShape", () => {
  it("produces `segments` points per input circle, each at the right distance from its center", () => {
    const points = ringPointsForShape([{ x: 10, y: 10, radius: 2 }], 8);
    expect(points.length).toBe(8);
    for (const p of points) {
      expect(Math.hypot(p.x - 10, p.y - 10)).toBeCloseTo(2, 9);
    }
  });

  it("produces independent rings for multiple circles", () => {
    const points = ringPointsForShape(
      [{ x: 0, y: 0, radius: 1 }, { x: 10, y: 0, radius: 1 }],
      6,
    );
    expect(points.length).toBe(12);
    const nearOrigin = points.filter((p) => Math.hypot(p.x, p.y) < 2);
    const nearTen = points.filter((p) => Math.hypot(p.x - 10, p.y) < 2);
    expect(nearOrigin.length).toBe(6);
    expect(nearTen.length).toBe(6);
  });

  it("feeding a single circle's ring into convexHull yields a convex approximation enclosing the circle", () => {
    const ring = ringPointsForShape([{ x: 0, y: 0, radius: 5 }], 16);
    const hull = convexHull(ring);
    expect(hull.length).toBeGreaterThanOrEqual(8);
    // every hull vertex should be exactly on the circle (radius 5)
    for (const p of hull) expect(Math.hypot(p.x, p.y)).toBeCloseTo(5, 9);
  });
});
