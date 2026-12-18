/**
 * A dedicated Gray-Scott reaction-diffusion layer representing a gas
 * giant's visible atmosphere -- clouds and storms -- kept separate
 * from a body's interior IAS chemistry (the density/energy/cohesion/
 * volatility channels merged through real accretion). The two answer
 * different questions: interior chemistry is "what this body is made
 * of," atmosphere is "what its weather looks like right now."
 *
 * This is NOT a new simulation engine. It reuses the exact same tested
 * Gray-Scott primitives the rest of this project's chemistry already
 * runs on (createGrayScottState, step, stampDisturbancePatch,
 * deriveParams from @ias) -- just a second, independently-parameterized
 * application of the same one, deliberately forced into the "spots"
 * pattern preset (see @ias/index's own PATTERN_PRESETS) so storms are
 * the expected outcome, not a free random draw that might land
 * somewhere non-pattern-forming.
 *
 * Real, measured finding this design responds to (see
 * docs/ARCHITECTURE.md's stage-1 Planet Deep-Dive entry, and this
 * module's own benchmark before ATMOSPHERE_RESOLUTION was chosen):
 * at the interior chemistry's own resolution (12x12), the project's
 * real, unmodified "spots" preset (feedRate=0.035, killRate=0.065,
 * diffusionU=0.16, diffusionV=0.08 -- diffusionU/V are fixed constants
 * in deriveParams, not preset-specific) homogenizes to a flat,
 * near-zero-variance field within a few hundred steps every time
 * tried -- the grid is simply too small for this diffusion rate to
 * leave room for a stable spot wavelength; it isn't a parameter choice
 * this module can route around while still reusing the project's real,
 * tested diffusion constants. A direct benchmark scan (resolutions 12,
 * 16, 24, 32, 48, 64, 96; same preset; v-channel variance measured at
 * step 300 and again at step 1000 with no further intervention) found
 * variance at resolution 12/16 decays to effectively zero by step 300
 * and stays there, while resolution 24 and up reaches and HOLDS real,
 * non-decaying variance through 1000 steps with no reforcing needed at
 * all -- "spots" is a genuinely stable attractor there, just not on a
 * grid as small as the interior chemistry's. ATMOSPHERE_RESOLUTION is
 * picked from that scan, not matched to the interior chemistry's 12x12
 * (an assumption this module started with and the benchmark directly
 * disproved). REFORCING_INTERVAL_TICKS is kept anyway, not to prevent
 * decay (the benchmark showed resolution 32 doesn't need that), but so
 * the field stays visibly, continuously active rather than settling
 * into one static arrangement of spots over an indefinite Deep-Dive
 * viewing session -- a real gas giant's atmosphere keeps receiving
 * fresh convective energy, it doesn't just reach one picture and stop.
 */
import { createRng, type Seed } from "@core/rng";
import { createGrayScottState, step, stampDisturbancePatch, type GrayScottState, type GrayScottParams } from "@ias/reaction-diffusion";
import { deriveParams } from "@ias/index";

export const ATMOSPHERE_RESOLUTION = 32;
export const ATMOSPHERE_GENERATION_STEPS = 300;
export const REFORCING_INTERVAL_TICKS = 300;
export const REFORCING_PATCH_RADIUS = 2;

export interface AtmosphereState {
  readonly resolution: number;
  readonly field: GrayScottState;
  readonly params: GrayScottParams;
  readonly seed: Seed;
  tick: number;
}

export function createAtmosphere(seed: Seed): AtmosphereState {
  const rng = createRng(seed);
  const field = createGrayScottState(ATMOSPHERE_RESOLUTION, rng.child("atmosphere-seed"));
  const params = deriveParams(rng.child("atmosphere-params"), "spots");
  for (let i = 0; i < ATMOSPHERE_GENERATION_STEPS; i++) step(field, params);
  return { resolution: ATMOSPHERE_RESOLUTION, field, params, seed, tick: 0 };
}

/** Advances one real tick, in place (mutates `atmosphere.field.u/.v` and
 * `atmosphere.tick` -- the same object reference stays valid across
 * calls, consistent with how GrayScottState.step already works
 * elsewhere in this project). */
export function stepAtmosphere(atmosphere: AtmosphereState): void {
  step(atmosphere.field, atmosphere.params);
  atmosphere.tick += 1;
  if (atmosphere.tick % REFORCING_INTERVAL_TICKS === 0) {
    const rng = createRng(atmosphere.seed).child(`reforce-${atmosphere.tick}`);
    const cx = rng.nextInt(0, atmosphere.resolution - 1);
    const cy = rng.nextInt(0, atmosphere.resolution - 1);
    stampDisturbancePatch(atmosphere.field, cx, cy, REFORCING_PATCH_RADIUS);
  }
}
