/**
 * Pure isometric-projection geometry for the World lab's renderer.
 *
 * No DOM, no canvas -- just the math, so it can be unit-tested directly
 * (see `isometric.test.ts`) rather than only eyeballed through a canvas,
 * and reused by `view.ts` without duplicating formulas.
 *
 * Standard 2:1 diamond isometric projection: a grid cell (lx, ly) in
 * LOCAL viewport coordinates (0..vpW-1, 0..vpH-1 -- the caller translates
 * a real grid cellIdx into these before calling, by subtracting the
 * viewport's own x0/y0) maps to a screen point whose horizontal position
 * depends on (lx - ly) and vertical position on (lx + ly), the standard
 * axis pairing for diamond-tile iso rendering.
 *
 * Tile height is driven by this project's own REAL `geology.elevation`
 * field (already computed by every genesis world; see `geology.ts`) --
 * nothing invented here. `elevationFrac` (0..1) is the caller's
 * responsibility to compute, by normalizing the real elevation range
 * currently visible in the viewport, so the extrusion is relative to
 * what's actually on screen rather than an arbitrary absolute scale.
 */

export interface IsoProjection {
  readonly originX: number;
  readonly originY: number;
  readonly tileW: number;
  readonly tileH: number;
  /** Max pixel height a fully-elevated (elevationFrac=1) tile is raised
   * above a fully-low (elevationFrac=0) one. A display convention. */
  readonly maxElevationPx: number;
}

export interface IsoPoint {
  readonly x: number;
  readonly y: number;
}

/** Fraction of tileH that the tallest real elevation currently in view
 * is allowed to raise a tile -- a stated display convention, not a
 * measurement of anything physical. */
const ELEVATION_HEIGHT_FACTOR = 2.2;
/** Extra vertical headroom reserved above the diamond for standing
 * sprites and selection highlights, as a multiple of tileH. */
const SPRITE_HEADROOM_FACTOR = 2.5;
/** Fraction of the canvas the projection is allowed to fill, leaving a
 * margin so tiles/sprites at the edge of the viewport aren't clipped. */
const FILL_FRACTION = 0.9;

/**
 * Picks a tile size (and the resulting origin/elevation budget) so that
 * a vpW x vpH diamond grid, including its real-elevation extrusion and
 * room for standing sprites, fits inside a canvasWidth x canvasHeight
 * canvas. Derives the tile size from whichever of the width or height
 * constraint is tighter, rather than assuming one always binds -- a
 * tall/narrow canvas and a wide/short one both need to produce tiles
 * that actually fit (see isometric.test.ts's fits-on-canvas assertions
 * across a range of aspect ratios).
 */
export function computeIsoProjection(
  vpW: number,
  vpH: number,
  canvasWidth: number,
  canvasHeight: number,
): IsoProjection {
  const span = Math.max(1, vpW + vpH);

  const tileWFromWidth = (canvasWidth * FILL_FRACTION) / span;

  const heightBudgetFactor = span / 2 + ELEVATION_HEIGHT_FACTOR + SPRITE_HEADROOM_FACTOR;
  const tileHFromHeight = (canvasHeight * FILL_FRACTION) / heightBudgetFactor;
  const tileWFromHeight = tileHFromHeight * 2;

  const tileW = Math.max(2, Math.min(tileWFromWidth, tileWFromHeight));
  const tileH = tileW / 2;
  const maxElevationPx = tileH * ELEVATION_HEIGHT_FACTOR;

  const originX = canvasWidth / 2;
  // Reserve the same sprite headroom above the topmost (fully elevated)
  // tile that was already budgeted into tileH's height-constraint
  // derivation above -- otherwise that reserved space is subtracted from
  // the available canvas but never actually placed where it's needed.
  const originY = maxElevationPx + tileH * SPRITE_HEADROOM_FACTOR;

  return { originX, originY, tileW, tileH, maxElevationPx };
}

/**
 * Projects a LOCAL (lx, ly) grid position (0-based within the current
 * viewport window) plus a normalized elevation fraction (0..1, already
 * scaled by the caller from the real visible elevation range) to a
 * screen point.
 */
export function projectIso(lx: number, ly: number, elevationFrac: number, proj: IsoProjection): IsoPoint {
  const x = proj.originX + (lx - ly) * (proj.tileW / 2);
  const y = proj.originY + (lx + ly) * (proj.tileH / 2) - elevationFrac * proj.maxElevationPx;
  return { x, y };
}

/**
 * Inverse of `projectIso`, ignoring elevation -- a stated simplification.
 * Click hit-testing in this view already searches for the nearest real
 * entity within a small grid-distance tolerance rather than expecting a
 * pixel-exact match, so the few cells of elevation-driven ambiguity near
 * a click point don't change which entity is selected in practice.
 * Returns a possibly fractional/out-of-range (lx, ly); the caller rounds
 * and clamps to the real viewport bounds.
 */
export function unprojectIso(screenX: number, screenY: number, proj: IsoProjection): IsoPoint {
  const dx = screenX - proj.originX;
  const dy = screenY - proj.originY;
  const sum = dy / (proj.tileH / 2);
  const diff = dx / (proj.tileW / 2);
  const lx = (sum + diff) / 2;
  const ly = (sum - diff) / 2;
  return { x: lx, y: ly };
}

/** Depth key for painter's-algorithm back-to-front sorting: farther
 * (smaller lx+ly) tiles/sprites are drawn first so nearer ones overdraw
 * them, standard for diamond iso rendering. */
export function isoDepth(lx: number, ly: number): number {
  return lx + ly;
}
