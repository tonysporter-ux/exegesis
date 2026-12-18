/**
 * Turns a planet's real, low-resolution chemistry grid (12x12 by this
 * project's own ACCRETION_RESOLUTION convention) into the pixel data a
 * 3D sphere renderer needs: a smooth, high-resolution equirectangular
 * color texture plus a matching bump/displacement map, both read
 * entirely off the real simulated channels -- no invented noise, no
 * procedural texture generator standing in for the simulation.
 *
 * Projection convention, stated plainly: the simulation grid is a
 * torus (both x and y wrap -- see the %-based wraparound indexing in
 * reaction-diffusion.ts's own laplacian/stepping code, which this
 * reuses no formula from, only the same wraparound convention, so the
 * texture's left/right seam matches the field's own real periodicity).
 * Mapped onto a sphere via equirectangular projection (x -> longitude,
 * y -> latitude), this is honestly imperfect: a torus does not pinch
 * at the poles the way a real sphere does, so the top/bottom rows of
 * the texture will show the same kind of banding as every other row,
 * not a true polar singularity. That's a stated simplification, not a
 * hidden one -- a genuinely spherical (not toroidal) reaction-diffusion
 * grid would need a different discretization than this project's
 * existing, well-tested one, which this module deliberately does not
 * rebuild.
 *
 * Color formula reuses this project's existing per-body tinting
 * convention from gravity/view.ts's chemistryColor (R = density, G =
 * cohesion, B = volatility, scaled) for visual continuity between the
 * lab's 2D dot-tinting and this sphere's surface coloring, extended
 * with energy as a real derived brightness/heat term (not a fourth
 * arbitrary channel bolted on cosmetically -- energy is literally
 * System A's v channel, the same one driving the field's own
 * dynamics) and density as a real bump/displacement source (higher
 * local density reads as raised terrain, lower as a basin -- an
 * honest, if simple, read of the one channel most analogous to mass
 * concentration).
 *
 * An optional atmosphere layer (gas giants only -- see
 * @atmosphere/index and gravity/accretion.ts's isGasGiant) is
 * composited on top of the interior-chemistry surface as real,
 * data-driven clouds: its own V channel (where Gray-Scott's "spots"
 * pattern actually concentrates -- see atmosphere/index.ts's own
 * doc comment for why this preset and resolution were chosen) is read
 * as cloud opacity and alpha-blended over the surface color with a
 * pale, cloud-like tint, sampled independently at the atmosphere's own
 * resolution (not the interior chemistry's -- the two fields are
 * unrelated grids of different sizes). This is a real reaction-
 * diffusion field's own spot structure read as clouds, not a
 * decorative overlay.
 */
import type { FieldChannelName } from "@core/types";
import type { GrayScottState } from "@ias/reaction-diffusion";

export interface SphereTexture {
  readonly width: number;
  readonly height: number;
  /** RGBA, width*height*4 bytes, row-major, top-left origin (same
   * convention ImageData uses, so this can be wrapped in one directly). */
  readonly color: Uint8ClampedArray;
  /** One value per pixel, width*height, in [0, 1]; feed to a
   * displacement/bump map. Derived from the real density channel. */
  readonly bump: Float32Array;
}

function wrap(i: number, n: number): number {
  return ((i % n) + n) % n;
}

/** Toroidal bilinear sample: `field` is a resolution*resolution grid;
 * `fx`/`fy` are continuous grid coordinates (not necessarily integer,
 * not necessarily in-range -- wrapped on both axes, matching the real
 * simulation's own wraparound convention). */
function sampleBilinearWrapped(field: Float64Array, resolution: number, fx: number, fy: number): number {
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const x0w = wrap(x0, resolution);
  const x1w = wrap(x0 + 1, resolution);
  const y0w = wrap(y0, resolution);
  const y1w = wrap(y0 + 1, resolution);
  const v00 = field[y0w * resolution + x0w] ?? 0;
  const v10 = field[y0w * resolution + x1w] ?? 0;
  const v01 = field[y1w * resolution + x0w] ?? 0;
  const v11 = field[y1w * resolution + x1w] ?? 0;
  const top = v00 * (1 - tx) + v10 * tx;
  const bottom = v01 * (1 - tx) + v11 * tx;
  return top * (1 - ty) + bottom * ty;
}

export function buildSphereTexture(
  channels: Record<FieldChannelName, Float64Array>,
  resolution: number,
  width: number,
  height: number,
  atmosphere?: GrayScottState,
): SphereTexture {
  const color = new Uint8ClampedArray(width * height * 4);
  const bump = new Float32Array(width * height);

  for (let py = 0; py < height; py++) {
    // Sample centers, not edges, so pixel 0 and pixel (height-1) are not
    // literally duplicated on top of each other at the wrap seam.
    const fy = ((py + 0.5) / height) * resolution;
    for (let px = 0; px < width; px++) {
      const fx = ((px + 0.5) / width) * resolution;
      const density = sampleBilinearWrapped(channels.density, resolution, fx, fy);
      const energy = sampleBilinearWrapped(channels.energy, resolution, fx, fy);
      const cohesion = sampleBilinearWrapped(channels.cohesion, resolution, fx, fy);
      const volatility = sampleBilinearWrapped(channels.volatility, resolution, fx, fy);

      const heat = Math.min(1, energy * 4); // energy channels run small; a real, stated scale-up so it's visible at all
      let r = Math.min(1, density + heat * 0.5);
      let g = Math.min(1, cohesion);
      let b = Math.min(1, volatility * 2);

      if (atmosphere) {
        // Sampled independently at the atmosphere's own resolution --
        // same longitude/latitude angle, unrelated grid size.
        const afx = ((px + 0.5) / width) * atmosphere.resolution;
        const afy = ((py + 0.5) / height) * atmosphere.resolution;
        const cloudV = sampleBilinearWrapped(atmosphere.v, atmosphere.resolution, afx, afy);
        const cloudAlpha = Math.min(1, cloudV * 2.5);
        // Pale, cloud-like tint (slightly blue-white), alpha-blended
        // over whatever the surface already was.
        r = r * (1 - cloudAlpha) + 0.92 * cloudAlpha;
        g = g * (1 - cloudAlpha) + 0.94 * cloudAlpha;
        b = b * (1 - cloudAlpha) + 0.98 * cloudAlpha;
      }

      const i = (py * width + px) * 4;
      color[i] = Math.round(r * 255);
      color[i + 1] = Math.round(g * 255);
      color[i + 2] = Math.round(b * 255);
      color[i + 3] = 255;
      bump[py * width + px] = Math.min(1, Math.max(0, density));
    }
  }

  return { width, height, color, bump };
}
