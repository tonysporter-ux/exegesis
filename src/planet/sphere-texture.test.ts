import { describe, expect, it } from "vitest";
import { buildSphereTexture } from "./sphere-texture";

const RES = 4;

function uniformChannels(values: { density: number; energy: number; cohesion: number; volatility: number }) {
  const n = RES * RES;
  return {
    density: new Float64Array(n).fill(values.density),
    energy: new Float64Array(n).fill(values.energy),
    cohesion: new Float64Array(n).fill(values.cohesion),
    volatility: new Float64Array(n).fill(values.volatility),
  };
}

describe("buildSphereTexture", () => {
  it("produces correctly sized color (RGBA) and bump buffers", () => {
    const channels = uniformChannels({ density: 0.5, energy: 0.1, cohesion: 0.3, volatility: 0.2 });
    const tex = buildSphereTexture(channels, RES, 16, 8);
    expect(tex.width).toBe(16);
    expect(tex.height).toBe(8);
    expect(tex.color.length).toBe(16 * 8 * 4);
    expect(tex.bump.length).toBe(16 * 8);
  });

  it("reproduces a uniform field as a uniform (seamless) texture", () => {
    const channels = uniformChannels({ density: 0.5, energy: 0.1, cohesion: 0.3, volatility: 0.2 });
    const tex = buildSphereTexture(channels, RES, 20, 12);
    const firstPixel = [tex.color[0], tex.color[1], tex.color[2], tex.color[3]];
    for (let i = 0; i < tex.width * tex.height; i++) {
      expect(tex.color[i * 4]).toBe(firstPixel[0]);
      expect(tex.color[i * 4 + 1]).toBe(firstPixel[1]);
      expect(tex.color[i * 4 + 2]).toBe(firstPixel[2]);
      expect(tex.color[i * 4 + 3]).toBe(firstPixel[3]);
    }
  });

  it("wraps seamlessly: the left and right edges of the texture are close in value (toroidal continuity)", () => {
    const n = RES * RES;
    const density = new Float64Array(n);
    // A single real varying feature: density rises linearly across x so a
    // left/right discontinuity would be obvious if wrapping were broken.
    for (let y = 0; y < RES; y++) {
      for (let x = 0; x < RES; x++) density[y * RES + x] = x / RES;
    }
    const channels = {
      density,
      energy: new Float64Array(n),
      cohesion: new Float64Array(n),
      volatility: new Float64Array(n),
    };
    const width = 64;
    const tex = buildSphereTexture(channels, RES, width, 16);
    const leftR = tex.color[0 * 4]!;
    const rightR = tex.color[(width - 1) * 4]!;
    expect(Math.abs(leftR - rightR)).toBeLessThan(40); // close, not identical (sampled at different sub-cell offsets)
  });

  it("derives the red channel from density and the heat-boosted energy term", () => {
    const low = buildSphereTexture(uniformChannels({ density: 0.1, energy: 0, cohesion: 0, volatility: 0 }), RES, 4, 4);
    const high = buildSphereTexture(uniformChannels({ density: 0.9, energy: 0, cohesion: 0, volatility: 0 }), RES, 4, 4);
    expect(high.color[0]!).toBeGreaterThan(low.color[0]!);
  });

  it("derives the green channel from cohesion and the blue channel from volatility", () => {
    const base = buildSphereTexture(uniformChannels({ density: 0, energy: 0, cohesion: 0.2, volatility: 0.2 }), RES, 4, 4);
    const moreCohesion = buildSphereTexture(uniformChannels({ density: 0, energy: 0, cohesion: 0.8, volatility: 0.2 }), RES, 4, 4);
    const moreVolatility = buildSphereTexture(uniformChannels({ density: 0, energy: 0, cohesion: 0.2, volatility: 0.8 }), RES, 4, 4);
    expect(moreCohesion.color[1]!).toBeGreaterThan(base.color[1]!);
    expect(moreVolatility.color[2]!).toBeGreaterThan(base.color[2]!);
  });

  it("derives the bump map directly from the density channel, clamped to [0, 1]", () => {
    const channels = uniformChannels({ density: 0.73, energy: 0, cohesion: 0, volatility: 0 });
    const tex = buildSphereTexture(channels, RES, 4, 4);
    for (const v of tex.bump) expect(v).toBeCloseTo(0.73, 5);

    const extreme = uniformChannels({ density: 5, energy: 0, cohesion: 0, volatility: 0 });
    const texExtreme = buildSphereTexture(extreme, RES, 4, 4);
    for (const v of texExtreme.bump) expect(v).toBeLessThanOrEqual(1);
  });

  it("is deterministic for the same inputs", () => {
    const channels = uniformChannels({ density: 0.4, energy: 0.2, cohesion: 0.6, volatility: 0.1 });
    const a = buildSphereTexture(channels, RES, 32, 16);
    const b = buildSphereTexture(channels, RES, 32, 16);
    expect(Array.from(a.color)).toEqual(Array.from(b.color));
    expect(Array.from(a.bump)).toEqual(Array.from(b.bump));
  });
});

describe("buildSphereTexture with an atmosphere layer", () => {
  const ATMO_RES = 6;

  function uniformAtmosphere(v: number) {
    const n = ATMO_RES * ATMO_RES;
    return { resolution: ATMO_RES, u: new Float64Array(n).fill(1 - v), v: new Float64Array(n).fill(v) };
  }

  it("without an atmosphere, the surface color is unchanged from the no-atmosphere formula", () => {
    const channels = uniformChannels({ density: 0.5, energy: 0.1, cohesion: 0.3, volatility: 0.2 });
    const withoutCall = buildSphereTexture(channels, RES, 8, 8);
    const explicitlyUndefined = buildSphereTexture(channels, RES, 8, 8, undefined);
    expect(Array.from(withoutCall.color)).toEqual(Array.from(explicitlyUndefined.color));
  });

  it("a dense cloud (high atmosphere V) pulls the surface color toward the pale cloud tint", () => {
    const channels = uniformChannels({ density: 0.1, energy: 0, cohesion: 0.1, volatility: 0.1 }); // dark surface
    const noClouds = buildSphereTexture(channels, RES, 8, 8, uniformAtmosphere(0));
    const thickClouds = buildSphereTexture(channels, RES, 8, 8, uniformAtmosphere(1));
    // Clouds are pale (high R/G/B) -- a thick cloud layer should read
    // noticeably brighter than a dark surface with no clouds at all.
    expect(thickClouds.color[0]!).toBeGreaterThan(noClouds.color[0]!);
    expect(thickClouds.color[1]!).toBeGreaterThan(noClouds.color[1]!);
    expect(thickClouds.color[2]!).toBeGreaterThan(noClouds.color[2]!);
  });

  it("zero cloud density leaves the surface color unchanged", () => {
    const channels = uniformChannels({ density: 0.5, energy: 0.1, cohesion: 0.3, volatility: 0.2 });
    const without = buildSphereTexture(channels, RES, 8, 8);
    const withZeroClouds = buildSphereTexture(channels, RES, 8, 8, uniformAtmosphere(0));
    expect(Array.from(withZeroClouds.color)).toEqual(Array.from(without.color));
  });

  it("samples the atmosphere at its own resolution, independent of the interior chemistry's", () => {
    const channels = uniformChannels({ density: 0.5, energy: 0, cohesion: 0.5, volatility: 0 });
    const n = ATMO_RES * ATMO_RES;
    const u = new Float64Array(n).fill(1);
    const v = new Float64Array(n).fill(0);
    // One real bright spot in the atmosphere's own grid, at a location
    // that would be out of range for the (smaller) interior chemistry
    // grid -- proves the atmosphere is sampled on its own coordinate
    // system, not accidentally reusing the interior's resolution.
    v[ATMO_RES * ATMO_RES - 1] = 1;
    u[ATMO_RES * ATMO_RES - 1] = 0;
    const tex = buildSphereTexture(channels, RES, 40, 40, { resolution: ATMO_RES, u, v });
    // Somewhere in the texture should show the cloud's pale tint.
    let foundCloud = false;
    for (let i = 0; i < tex.width * tex.height; i++) {
      if (tex.color[i * 4]! > 200 && tex.color[i * 4 + 2]! > 200) foundCloud = true;
    }
    expect(foundCloud).toBe(true);
  });
});
