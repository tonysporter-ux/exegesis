import { describe, expect, it } from "vitest";
import { computeIsoProjection, isoDepth, projectIso, unprojectIso } from "./isometric";

describe("computeIsoProjection", () => {
  it("always keeps tileH exactly tileW/2 (the stated 2:1 diamond ratio)", () => {
    for (const [vpW, vpH, cw, ch] of [
      [30, 30, 1000, 700],
      [19, 19, 800, 500],
      [5, 5, 300, 900],
      [30, 10, 1200, 400],
    ] as const) {
      const proj = computeIsoProjection(vpW, vpH, cw, ch);
      expect(proj.tileH).toBeCloseTo(proj.tileW / 2, 9);
    }
  });

  it("never produces a non-positive tile size, even for a degenerate 1x1 viewport", () => {
    const proj = computeIsoProjection(1, 1, 400, 400);
    expect(proj.tileW).toBeGreaterThan(0);
    expect(proj.tileH).toBeGreaterThan(0);
  });

  it("shrinks tiles for a larger viewport on the same canvas (more cells, smaller tiles)", () => {
    const small = computeIsoProjection(10, 10, 900, 700);
    const large = computeIsoProjection(30, 30, 900, 700);
    expect(large.tileW).toBeLessThan(small.tileW);
  });

  it("fits every real grid cell's projected point (across the full elevationFrac range) inside the canvas, including a sprite-height margin above and the elevation skirt below -- for a representative range of canvas aspect ratios and viewport sizes", () => {
    const cases: Array<[number, number, number, number]> = [
      [30, 30, 1000, 700], // whole default 30x30 world, typical desktop
      [19, 19, 1000, 700], // zoomed window, typical desktop
      [30, 30, 1400, 500], // wide/short canvas
      [19, 19, 400, 800], // narrow/tall canvas (mobile-ish)
      [9, 9, 800, 600], // small zoom radius
    ];
    for (const [vpW, vpH, canvasWidth, canvasHeight] of cases) {
      const proj = computeIsoProjection(vpW, vpH, canvasWidth, canvasHeight);
      // Reasonable margin for a standing sprite drawn above its tile top.
      const spriteHeightPx = proj.tileH * 2;
      for (let lx = 0; lx < vpW; lx++) {
        for (let ly = 0; ly < vpH; ly++) {
          for (const elevationFrac of [0, 0.5, 1]) {
            const p = projectIso(lx, ly, elevationFrac, proj);
            expect(p.x).toBeGreaterThanOrEqual(-proj.tileW);
            expect(p.x).toBeLessThanOrEqual(canvasWidth + proj.tileW);
            expect(p.y - spriteHeightPx).toBeGreaterThanOrEqual(-proj.tileH);
            expect(p.y).toBeLessThanOrEqual(canvasHeight + proj.tileH);
          }
        }
      }
    }
  });
});

describe("projectIso / unprojectIso", () => {
  it("round-trips at elevationFrac=0 for every cell in a representative viewport, within floating-point tolerance", () => {
    const proj = computeIsoProjection(20, 20, 900, 700);
    for (let lx = 0; lx < 20; lx++) {
      for (let ly = 0; ly < 20; ly++) {
        const p = projectIso(lx, ly, 0, proj);
        const back = unprojectIso(p.x, p.y, proj);
        expect(back.x).toBeCloseTo(lx, 6);
        expect(back.y).toBeCloseTo(ly, 6);
      }
    }
  });

  it("raising elevationFrac strictly decreases screen y (moves the point up), monotonically", () => {
    const proj = computeIsoProjection(20, 20, 900, 700);
    const ys = [0, 0.25, 0.5, 0.75, 1].map((e) => projectIso(7, 11, e, proj).y);
    for (let i = 1; i < ys.length; i++) {
      expect(ys[i]!).toBeLessThan(ys[i - 1]!);
    }
  });

  it("elevationFrac never changes screen x (only y)", () => {
    const proj = computeIsoProjection(20, 20, 900, 700);
    const xs = [0, 0.3, 0.6, 1].map((e) => projectIso(7, 11, e, proj).x);
    for (const x of xs) expect(x).toBeCloseTo(xs[0]!, 9);
  });
});

describe("isoDepth", () => {
  it("is monotonically non-decreasing as a cell moves further right-and-down (the real painter's-algorithm draw order)", () => {
    expect(isoDepth(0, 0)).toBeLessThan(isoDepth(1, 0));
    expect(isoDepth(0, 0)).toBeLessThan(isoDepth(0, 1));
    expect(isoDepth(2, 2)).toBeLessThan(isoDepth(3, 3));
  });

  it("agrees for two cells that are equally far along the diagonal from different axes (standard diamond iso has no preferred axis)", () => {
    expect(isoDepth(5, 2)).toBe(isoDepth(2, 5));
  });
});
