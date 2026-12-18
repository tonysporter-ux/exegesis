/**
 * IAS — origin-field generation ("big bang" layer).
 *
 * Grounded in an actual reaction-diffusion simulation (Gray-Scott model)
 * rather than static noise: two chemical systems evolve over real
 * timesteps and self-organize into discrete, recurring structures. This
 * is a concrete instance of the "Lala" process-ontology design —
 * continuous processes individuating into stable patterns through their
 * own dynamics, not objects assigned from the start and not a heuristic
 * layered on top of noise after the fact.
 *
 * System A produces the density/energy channels; System B produces
 * cohesion/volatility, with B's feed rate locally modulated by A's
 * energy field each step — a real coupling between the two systems,
 * not an independent pair merely compared afterward. "Friction" (where
 * globs individuate) is computed from the correlated structure this
 * coupling actually produces, as a z-scored local correlation across
 * channels, not an arbitrary formula.
 *
 * Glob stability is measured, not assumed: after detection, both
 * systems keep running for PERSISTENCE_CHECK_STEPS more steps, and
 * stability is the fraction of a glob's cells still high-friction
 * afterward. A region that was high-friction for one instant but
 * dissolves isn't treated as a stable structure just because it was
 * detected — this treats a glob the way Whitehead treats an "object":
 * a recurring process, verified by whether it recurs, not a label
 * applied to a single snapshot.
 *
 * Open design questions not yet addressed here (see docs/ARCHITECTURE.md):
 * - deriving environmental pressure properties (fertility, scarcity,
 *   accessibility, predictability) from this simulation's real behavior
 * - how a telos should bias underdetermined features without
 *   hard-scripting toward sapience
 */

import type { RngStream } from "@core/rng";
import type {
  FieldChannelName,
  IndividuatedGlob,
  OriginField,
  WorldId,
} from "@core/types";
import {
  createGrayScottState,
  stampDisturbancePatch,
  step,
  type GrayScottParams,
  type GrayScottState,
} from "./reaction-diffusion";

const CHANNELS: readonly FieldChannelName[] = [
  "density",
  "energy",
  "cohesion",
  "volatility",
];

/** How many timesteps System A/B run before their state is read off as
 * the origin field. Empirically checked (see ias/index.test.ts and the
 * preset table below): at 32x32 resolution, the presets below are still
 * developing at t=500 and essentially stable by t=2000-3000. 2500 is a
 * practical default; dropping it much lower reads patterns mid-formation. */
/** Exported so a caller that re-runs real Gray-Scott dynamics on a
 * derived grid (not a generated world) can run it for exactly as long
 * as a real world runs before its own first detection pass, rather than
 * inventing a separate settle-time constant. (An IAS-grounded
 * reproduction mechanism built from this and the other exports below
 * was attempted and set aside -- see docs/ARCHITECTURE.md's "IAS-
 * grounded reproduction: three failed designs" entry -- but the exports
 * themselves are correct and may still be useful to a future attempt.) */
export const DEFAULT_SIMULATION_STEPS = 2500;

/** How strongly System A's energy field perturbs System B's feed rate. */
/** Exported so other modules that re-run real Gray-Scott dynamics on a
 * derived (not world-generated) grid apply the exact same one-way A-to-B
 * coupling strength a real world uses, rather than guessing or
 * duplicating this number. See DEFAULT_SIMULATION_STEPS's comment above
 * for the IAS-grounded-reproduction attempt this was built for. */
export const COUPLING_STRENGTH = 0.1;

/** "pulsedFeed" duty cycle: active PULSE_WIDTH out of every PULSE_PERIOD
 * steps (20%), with strength scaled up during the active window so the
 * total dose over time matches continuous coupling -- a fair test of
 * "bursty vs continuous", not just "weaker because it's off more". */
const PULSE_PERIOD = 40;
const PULSE_WIDTH = 8;

/** Applies (or skips) B -> A interference for one timestep, in whichever
 * of the four structurally distinct forms was requested, optionally
 * combined with a continuously-present satellite field perturbing A's
 * feed rate. Isolated here so the production loop and the persistence-
 * check loop apply the exact same rule.
 *
 * Exported (in addition to being used internally by
 * generateOriginField/mergeOriginFields) so a caller that wants to keep
 * a real field evolving indefinitely -- rather than for a fixed,
 * pre-decided number of steps -- can drive the exact same production
 * stepping rule, instead of re-implementing or approximating it. */
export function stepAWithInterference(
  systemA: GrayScottState,
  paramsA: GrayScottParams,
  systemB: GrayScottState,
  mutual: boolean,
  kind: "feed" | "kill" | "diffusion" | "pulsedFeed",
  t: number,
  satelliteField?: Float64Array,
  satelliteStrength?: number,
): void {
  // Pre-scaled so that after step() multiplies by couplingStrength, the
  // applied magnitude equals satelliteStrength regardless of
  // COUPLING_STRENGTH's own value -- lets the satellite's intensity be
  // tuned independently of whatever interference is sharing the call.
  const satelliteTerm = (i: number): number =>
    satelliteField ? (satelliteField[i] ?? 0) * ((satelliteStrength ?? 0) / COUPLING_STRENGTH) : 0;
  const combineWithSatellite = (base: Float64Array | undefined): Float64Array | undefined => {
    if (!satelliteField) return base;
    const resolution = systemA.resolution;
    const combined = new Float64Array(resolution * resolution);
    for (let i = 0; i < combined.length; i++) {
      combined[i] = (base ? (base[i] ?? 0) : 0) + satelliteTerm(i);
    }
    return combined;
  };

  if (!mutual) {
    const feedModulation = combineWithSatellite(undefined);
    step(systemA, paramsA, feedModulation ? { feedModulation, couplingStrength: COUPLING_STRENGTH } : undefined);
    return;
  }
  switch (kind) {
    case "feed": {
      const feedModulation = combineWithSatellite(systemB.v);
      step(systemA, paramsA, { feedModulation: feedModulation ?? systemB.v, couplingStrength: COUPLING_STRENGTH });
      return;
    }
    case "kill": {
      const feedModulation = combineWithSatellite(undefined);
      step(systemA, paramsA, {
        killModulation: systemB.v,
        ...(feedModulation ? { feedModulation } : {}),
        couplingStrength: COUPLING_STRENGTH,
      });
      return;
    }
    case "diffusion": {
      const feedModulation = combineWithSatellite(undefined);
      step(systemA, paramsA, {
        diffusionModulation: systemB.v,
        ...(feedModulation ? { feedModulation } : {}),
        couplingStrength: COUPLING_STRENGTH,
      });
      return;
    }
    case "pulsedFeed": {
      const active = t % PULSE_PERIOD < PULSE_WIDTH;
      if (active) {
        const feedModulation = combineWithSatellite(systemB.v);
        step(systemA, paramsA, {
          feedModulation: feedModulation ?? systemB.v,
          couplingStrength: COUPLING_STRENGTH * (PULSE_PERIOD / PULSE_WIDTH),
        });
      } else {
        const feedModulation = combineWithSatellite(undefined);
        step(systemA, paramsA, feedModulation ? { feedModulation, couplingStrength: COUPLING_STRENGTH } : undefined);
      }
      return;
    }
  }
}

/** Builds the per-cell feed-rate-boost field for a satellite currently
 * at its orbital position at time t (wrapping distance, since the grid
 * is toroidal like everything else in this simulation). */
function buildSatelliteField(
  resolution: number,
  t: number,
  satellite: NonNullable<GenerateOriginFieldOptions["satellite"]>,
): Float64Array {
  const orbitRadius = satellite.orbitRadius ?? resolution / 3;
  const influenceRadius = satellite.influenceRadius ?? 3;
  const angle = (2 * Math.PI * t) / satellite.period;
  const cx = resolution / 2 + orbitRadius * Math.cos(angle);
  const cy = resolution / 2 + orbitRadius * Math.sin(angle);

  const field = new Float64Array(resolution * resolution);
  for (let y = 0; y < resolution; y++) {
    for (let x = 0; x < resolution; x++) {
      const dx = Math.min(Math.abs(x - cx), resolution - Math.abs(x - cx));
      const dy = Math.min(Math.abs(y - cy), resolution - Math.abs(y - cy));
      if (Math.sqrt(dx * dx + dy * dy) <= influenceRadius) {
        field[y * resolution + x] = 1;
      }
    }
  }
  return field;
}

interface AsteroidImpact {
  readonly tick: number;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

/** Draws a deterministic schedule of impact times/locations from the
 * same RNG stream that seeds everything else -- same seed, same
 * asteroid history, so runs with and without the option are otherwise
 * identical and comparable. */
function scheduleAsteroidImpacts(
  rng: RngStream,
  steps: number,
  resolution: number,
  options: NonNullable<GenerateOriginFieldOptions["asteroidImpacts"]>,
): AsteroidImpact[] {
  const impacts: AsteroidImpact[] = [];
  for (let i = 0; i < options.count; i++) {
    impacts.push({
      tick: rng.nextInt(1, steps - 1),
      cx: rng.nextInt(0, resolution - 1),
      cy: rng.nextInt(0, resolution - 1),
      radius: options.radius ?? 2 + rng.nextInt(0, 2),
    });
  }
  return impacts.sort((a, b) => a.tick - b.tick);
}

/** A fresh disturbance patch landing on System A mid-run -- same shape
 * as the initial seeding in createGrayScottState, just happening later
 * and at a random spot instead of at t=0. */
function applyAsteroidImpact(systemA: GrayScottState, impact: AsteroidImpact): void {
  stampDisturbancePatch(systemA, impact.cx, impact.cy, impact.radius);
}

/** Finds the (x, y) of the single highest-V cell in a field -- used by
 * a dispersal event as "where the established colony currently is,"
 * so a migration can be placed a genuine distance away from real,
 * live simulation state rather than a hand-picked or purely random
 * coordinate. Argmax rather than a weighted centroid deliberately:
 * averaging x-coordinates on a torus is unreliable when structure sits
 * near the wraparound seam (a cluster split across the seam would
 * average to the wrong side entirely), while a single peak cell has no
 * such failure mode. */
function findPeakCell(field: Float64Array, resolution: number): { x: number; y: number } {
  let best = -Infinity;
  let bestX = Math.floor(resolution / 2);
  let bestY = Math.floor(resolution / 2);
  for (let y = 0; y < resolution; y++) {
    for (let x = 0; x < resolution; x++) {
      const value = field[y * resolution + x] ?? 0;
      if (value > best) {
        best = value;
        bestX = x;
        bestY = y;
      }
    }
  }
  return { x: bestX, y: bestY };
}

/** A migration/colonization event: fresh disturbance patches land on
 * BOTH System A and System B at once, at a site offset from wherever
 * System A's structure currently peaks -- modelling descendants of an
 * already-established lineage dispersing to an empty, distant region of
 * the same world and starting a new coupled colony there, rather than
 * either (a) a single-system shock (applyAsteroidImpact, which only hits
 * A and is meant to test disruption, not seed a new cross-system niche)
 * or (b) a zone fixed in advance at t=0 (originZones, which can't react
 * to where the first lineage actually ended up forming). Landing
 * location is read off the LIVE simulation state at the chosen tick, not
 * guessed or fixed in advance -- an honest "how far away is far enough"
 * is left to the offset parameter and the empirical scan that tests it
 * (scripts/dispersal-scan.ts), not assumed here. */
function applyDispersalEvent(
  systemA: GrayScottState,
  systemB: GrayScottState,
  rng: RngStream,
  event: NonNullable<GenerateOriginFieldOptions["dispersalEvent"]>,
): void {
  const { resolution } = systemA;
  const peak = findPeakCell(systemA.v, resolution);
  const offset = event.offset ?? Math.floor(resolution / 2);
  const landingX = (peak.x + offset + resolution) % resolution;
  const patchCount = event.patchCount ?? 4;
  const radius = event.radius ?? 2;
  for (let p = 0; p < patchCount; p++) {
    // Scatter patches loosely around the landing site, same spread as
    // the initial-seeding patches (createGrayScottState), just anchored
    // to the dispersal site instead of the whole grid.
    const cx = (landingX + rng.nextInt(-4, 4) + resolution) % resolution;
    const cy = rng.nextInt(0, resolution - 1);
    stampDisturbancePatch(systemA, cx, cy, radius);
    stampDisturbancePatch(systemB, cx, cy, radius);
  }
}

/** How many standard deviations above the friction field's own mean a
 * cell must be to count as part of a glob. An *adaptive* threshold
 * rather than a fixed magic number: each world's coupling produces its
 * own friction distribution, so the threshold is computed relative to
 * that world's own statistics, not tuned once against one simulation
 * and assumed to generalize. Empirically checked (see index.test.ts)
 * at 1.0 standard deviations above the mean. */
const FRICTION_STD_MULTIPLIER = 1.0;

/** Below this, the friction field has no real variation (a channel
 * decayed to flat rather than sustaining a pattern) — without this
 * guard, a near-zero-variance friction field spuriously selects the
 * *entire* grid as a single "glob", since mean + k*std ≈ mean ≈ every
 * cell's value. Caught here and treated as zero individuation for that
 * world, not a nonsensical whole-grid glob. */
const MIN_FRICTION_STD = 1e-6;

/** How many additional timesteps run *after* globs are detected, purely
 * to test whether they persist. A glob is only a genuinely stable
 * structure (Whitehead's point that an "object" is really a recurring
 * process, not a snapshot) if it's still there later -- a region that
 * happened to be high-friction for one instant but dissolves on
 * continued simulation was a passing fluctuation, not real structure.
 * This replaces the previous stability metric (intra-region friction
 * variance), which saturated near 1.0 for nearly every glob and
 * therefore discriminated nothing. Exported so a caller re-individuating
 * a derived grid (not a generated world) with individuateChannels can
 * use the same real persistence window a world does, rather than
 * inventing its own. */
export const PERSISTENCE_CHECK_STEPS = 500;

export interface GenerateOriginFieldOptions {
  readonly world: WorldId;
  readonly rng: RngStream;
  /** Channel grids are resolution x resolution cells. */
  readonly resolution?: number;
  /** Override for faster tests; production code should use the default
   * so patterns have time to actually stabilize. */
  readonly steps?: number;
  /** EXPERIMENTAL, default false (unchanged production behavior): when
   * true, System A is also modulated by System B's field (from the
   * previous step, to keep the update causal), not just the other way
   * around. The production default is one-way (A -> B only); this is a
   * real second interference variable being tested, not yet adopted --
   * see scripts/coupling-scan.ts and scripts/interference-scan.ts. */
  readonly mutualCoupling?: boolean;
  /** Which mechanism carries B -> A interference when mutualCoupling is
   * true. Each is a structurally different kind of perturbation, not
   * just a different strength of the same one:
   *  - "feed": B's field perturbs A's feed rate (growth eagerness).
   *  - "kill": B's field perturbs A's kill rate (decay speed) instead.
   *  - "diffusion": B's field perturbs A's own diffusion rate (pattern
   *    wavelength/coherence) instead of either reaction term.
   *  - "pulsedFeed": same mechanism as "feed", but only active in
   *    periodic bursts (20% duty cycle) at matched total dose, instead
   *    of continuously.
   * Defaults to "feed" (matches the original mutualCoupling behavior)
   * and has no effect when mutualCoupling is false. */
  readonly interferenceKind?: "feed" | "kill" | "diffusion" | "pulsedFeed";
  /** EXPERIMENTAL, default off: a fixed number of one-off external
   * shocks to System A at random (seeded) times and locations during
   * the main simulation -- a fresh disturbance patch injected directly
   * into the field, the same way the initial seeding patches work, just
   * landing mid-run instead of at t=0. Tests whether external shocks
   * destroy existing structure, create new niches that go on to be
   * genuinely durable, or do nothing once the persistence check runs. */
  readonly asteroidImpacts?: {
    readonly count: number;
    readonly radius?: number;
  };
  /** EXPERIMENTAL, default off: a continuously present, slowly orbiting
   * local disturbance -- a "moon" -- that circles the grid center at a
   * fixed radius and locally perturbs System A's feed rate throughout
   * the run (composes with whatever interferenceKind is active, if
   * any). Unlike an asteroid impact this never stops; the question is
   * whether its orbit leaves a lasting trail of structure (a "tidal"
   * niche) rather than one momentary disturbance. */
  readonly satellite?: {
    readonly period: number;
    readonly orbitRadius?: number;
    readonly influenceRadius?: number;
    readonly strength?: number;
  };
  /** EXPERIMENTAL, default off (unchanged production behavior): seeds
   * System A and System B's initial disturbance patches into `count`
   * separate x-axis bands, `margin` cells apart, instead of scattering
   * them across the whole grid. Tests a single-run alternative to
   * composing two separate `generateOriginField` calls after the fact
   * (src/biology/dual-origin.ts): every other mechanism here --
   * mutualCoupling, interferenceKind, asteroids, satellite -- applies
   * uniformly across the whole grid, which empirically pulls any
   * cross-system-correlated region toward one dominant locus
   * regardless of initial scatter (see docs/ARCHITECTURE.md's biology
   * ladder findings). Confining only the *starting* disturbance to
   * separate bands, while leaving the physics itself untouched, is the
   * most honest single-run attempt at giving two regions their own
   * chance: nothing about the ongoing simulation is regionalized or
   * fabricated, only where the initial perturbation goes. Diffusion
   * can still let the two bands interact over the run; whether `margin`
   * is wide enough for each band to develop its own LUCA/LECA-
   * qualifying niche is an open empirical question (see
   * scripts/origin-zones-scan.ts), not assumed here. */
  readonly originZones?: {
    readonly count: number;
    readonly margin?: number;
  };
  /** Default undefined (unchanged production behavior: both systems
   * draw a free random preset). See `deriveWorldParams`'s doc comment
   * for the measured finding this is grounded in. Forces System A
   * and/or System B to a named pattern preset instead of a free random
   * draw; the small per-world jitter still applies on top, and the rng
   * sequence is otherwise undisturbed (see `deriveParams`). */
  readonly presetOverride?: { readonly a?: PatternPresetName; readonly b?: PatternPresetName };
  /** EXPERIMENTAL, default off: at a single chosen tick mid-run, stamps
   * fresh disturbance patches onto BOTH System A and System B at once,
   * at a site offset from wherever System A's own structure currently
   * peaks (read off the live simulation, not fixed in advance) -- a
   * migration/dispersal event, modelling an already-established
   * lineage sending out a colony to a distant, empty region of the same
   * world. The third single-run alternative to dual-origin composition
   * (src/biology/dual-origin.ts) and originZones (above): originZones
   * fixes two starting regions before anything has happened; this
   * instead lets ONE lineage establish first, then disperses relative
   * to where it actually ended up, which is arguably the more
   * biologically honest reading of "two independent origins" in a
   * single continuous world. Whether the new colony has time left (tick
   * to steps) to independently reach LUCA/LECA, and whether `offset` is
   * far enough for it to develop without just merging back into the
   * first lineage's basin of attraction, are open empirical questions
   * (see scripts/dispersal-scan.ts), not assumed here. */
  readonly dispersalEvent?: {
    readonly tick: number;
    readonly offset?: number;
    readonly patchCount?: number;
    readonly radius?: number;
  };
  /** EXPERIMENTAL, default off (unchanged production behavior otherwise):
   * when true, the returned field also carries a `live` handle onto the
   * real, still-mutable Gray-Scott state (System A/B), rather than only
   * the frozen `channels` snapshot. This is NOT a re-run of the
   * channel-patch.ts/"IAS-grounded reproduction" attempt (see
   * ARCHITECTURE.md's "three failed designs" entry) -- that work tried
   * to bootstrap NEW structure on small, derived/cropped canvases
   * outside the scale this physics was tuned for, and failed two
   * different ways (fragmentation, or System B collapsing to zero).
   * This instead just keeps stepping the SAME full-resolution,
   * already-settled field the world itself already is -- the exact
   * state PERSISTENCE_CHECK_STEPS already proves stays stable for 500
   * further real steps under its own real coupling. Continuing it
   * further live is the same kind of step, not a new, untested one.
   * `live` resumes from the point after the persistence check (more
   * settled than the detection-time snapshot `channels` holds, not
   * less), and does not carry forward satellite/asteroid/dispersal
   * scheduling -- only the real mutualCoupling/interferenceKind
   * dynamics every world already runs continue. */
  readonly keepLive?: boolean;
}

/** A live, steppable handle onto a field's real Gray-Scott state --
 * `channels` always reflects whatever System A/B currently hold
 * (re-read fresh after every `step()` call, since `step()` replaces the
 * underlying arrays rather than mutating them in place), and `step()`
 * advances both systems by exactly one more real timestep under the
 * field's own real coupling config. See `keepLive`'s doc comment above
 * for why this is safe to add (reusing already-proven-stable state)
 * versus the channel-patch.ts failure it is deliberately NOT a repeat
 * of. */
export interface LiveFieldState {
  readonly channels: Readonly<Record<FieldChannelName, Float64Array>>;
  step(): void;
}

export interface GeneratedOriginField extends OriginField {
  readonly live?: LiveFieldState;
}

function makeLiveField(
  systemA: GrayScottState,
  paramsA: GrayScottParams,
  systemB: GrayScottState,
  paramsB: GrayScottParams,
  mutual: boolean,
  interferenceKind: "feed" | "kill" | "diffusion" | "pulsedFeed",
  startTick: number,
): LiveFieldState {
  let t = startTick;
  return {
    get channels(): Readonly<Record<FieldChannelName, Float64Array>> {
      return { density: systemA.u, energy: systemA.v, cohesion: systemB.u, volatility: systemB.v };
    },
    step(): void {
      stepAWithInterference(systemA, paramsA, systemB, mutual, interferenceKind, t);
      step(systemB, paramsB, { feedModulation: systemA.v, couplingStrength: COUPLING_STRENGTH });
      t++;
    },
  };
}

// Diffusion constants fixed at the standard values: with a plain
// 4-neighbor Laplacian stencil and dt=1, the explicit scheme is only
// stable for diffusionU below roughly dx^2/(4*dt) = 0.25. 0.16/0.08 is
// the standard Gray-Scott parameterization (Pearson 1993) and is
// comfortably inside the stable range. (1.0/0.5, tried first, blew
// past that bound and clamp-oscillated into a frozen checkerboard
// within ~10 steps — a numerical artifact, not a real pattern.)
//
// Feed/kill pairs are curated presets, not sampled from the full
// [0,1]^2 space: empirically (see the diagnostic run in the project's
// history), most of that space just decays to a flat steady state —
// only narrow bands actually sustain a Turing pattern at this grid
// size. These five were checked out to t=3000 and confirmed to still
// hold non-trivial structure, not decay to uniform:
export const PATTERN_PRESET_NAMES = ["coral", "mitosis", "spots", "worms", "holes"] as const;

export type PatternPresetName = (typeof PATTERN_PRESET_NAMES)[number];

/** Exported read-only so research scripts can recover which preset a
 * given seed's System A / System B drew (by independently re-deriving
 * rngA.child("params") / rngB.child("params") and calling .pick on
 * this same array), without changing generateOriginField's own
 * behavior or signature. */
export const PATTERN_PRESETS: ReadonlyArray<Pick<GrayScottParams, "feedRate" | "killRate">> = [
  { feedRate: 0.0545, killRate: 0.062 }, // "coral"
  { feedRate: 0.0367, killRate: 0.0649 }, // "mitosis"
  { feedRate: 0.035, killRate: 0.065 }, // "spots"
  { feedRate: 0.058, killRate: 0.065 }, // "worms"
  { feedRate: 0.039, killRate: 0.058 }, // "holes"
];

/** Divides `resolution` into `count` equal-width x-axis bands with
 * `margin` cells of buffer before the first, between each pair, and
 * after the last. Pure geometry, no RNG involved, so it's trivially
 * deterministic and the same for System A and System B -- which is the
 * point: both systems need to place their zone-i patches in the SAME
 * band for cross-system co-location to be possible within that zone at
 * all. */
function computeZoneRanges(
  resolution: number,
  count: number,
  margin: number,
): ReadonlyArray<{ min: number; max: number }> {
  const usable = resolution - margin * (count + 1);
  const bandWidth = Math.floor(usable / count);
  const ranges: { min: number; max: number }[] = [];
  let cursor = margin;
  for (let i = 0; i < count; i++) {
    ranges.push({ min: cursor, max: cursor + bandWidth });
    cursor += bandWidth + margin;
  }
  return ranges;
}

/** Exported so a caller that needs to know exactly which real
 * feed/kill-rate params a given world's System A or System B is
 * actually running under -- e.g. to extract a channel patch around a
 * real niche for IAS-grounded reproduction -- can re-derive the same
 * values deterministically from that world's own rng, instead of
 * reimplementing this formula (and risking it drifting out of sync with
 * what generateOriginField actually used). */
export function deriveParams(rng: RngStream, presetOverride?: PatternPresetName): GrayScottParams {
  // Default (no override): unchanged -- a real random pick, still
  // consumed from `rng` even when an override is given below, so every
  // OTHER draw this rng stream would have produced downstream (the
  // jitter calls, in particular) lands in the exact same place in the
  // sequence whether or not a preset is forced. This is deliberate:
  // forcing a preset should change WHICH feed/kill rate this system
  // uses, not disturb the rng's own internal sequencing.
  const picked = rng.pick(PATTERN_PRESETS);
  const preset = presetOverride
    ? PATTERN_PRESETS[PATTERN_PRESET_NAMES.indexOf(presetOverride)]!
    : picked;
  // Small jitter so the seed still shapes the specific dynamics, not
  // just which of the five presets gets picked.
  const jitter = () => (rng.next() - 0.5) * 0.003;
  return {
    feedRate: preset.feedRate + jitter(),
    killRate: preset.killRate + jitter(),
    diffusionU: 0.16,
    diffusionV: 0.08,
  };
}

/** Re-derives the exact paramsA/paramsB a real world's generateOriginField
 * call used, from that same world's top-level rng -- same child-stream
 * labels ("ias:system-a"/"ias:system-b", then "params") generateOriginField
 * itself uses below, kept in one place so a caller can't silently drift
 * out of sync with them. Lets a caller that only has the world's
 * OriginField (and the rng/seed that produced it) reconstruct the real
 * physics a niche in it is actually running under, without re-running
 * the whole simulation.
 *
 * `presetOverride`, default undefined (unchanged production behavior):
 * forces System A and/or System B to a named preset instead of letting
 * the rng pick one freely. Grounded in a real, measured finding (see
 * docs/ARCHITECTURE.md's "tracing the upstream cause of rare viable
 * starting populations" entry): which of the five presets System A and
 * B each draw has a far bigger effect on whether a world ever reaches a
 * reproduction-ready population than any world-generation geometry
 * tried (origin zone count, margin, resolution) -- e.g. holes/coral
 * measured at an 8.7% rate of forming 2+ real organisms, versus under
 * 1% for an unbiased random draw. This doesn't touch any feed/kill-rate
 * VALUE -- it only picks which of the five already-validated presets
 * gets used, so it carries none of the risk of tuning the chemistry
 * parameters directly. */
export function deriveWorldParams(
  rng: RngStream,
  presetOverride?: { readonly a?: PatternPresetName; readonly b?: PatternPresetName },
): { paramsA: GrayScottParams; paramsB: GrayScottParams } {
  const rngA = rng.child("ias:system-a");
  const rngB = rng.child("ias:system-b");
  return {
    paramsA: deriveParams(rngA.child("params"), presetOverride?.a),
    paramsB: deriveParams(rngB.child("params"), presetOverride?.b),
  };
}

export function generateOriginField(
  options: GenerateOriginFieldOptions,
): GeneratedOriginField {
  const resolution = options.resolution ?? 32;
  const steps = options.steps ?? DEFAULT_SIMULATION_STEPS;

  const rngA = options.rng.child("ias:system-a");
  const rngB = options.rng.child("ias:system-b");
  const { paramsA, paramsB } = deriveWorldParams(options.rng, options.presetOverride);

  const zones = options.originZones;
  let systemA: GrayScottState;
  let systemB: GrayScottState;
  if (zones) {
    const margin = zones.margin ?? 8;
    const ranges = computeZoneRanges(resolution, zones.count, margin);
    const size = resolution * resolution;
    systemA = { resolution, u: new Float64Array(size).fill(1), v: new Float64Array(size).fill(0) };
    systemB = { resolution, u: new Float64Array(size).fill(1), v: new Float64Array(size).fill(0) };
    ranges.forEach((range, i) => {
      const zoneA = createGrayScottState(resolution, rngA.child(`init-zone-${i}`), range);
      const zoneB = createGrayScottState(resolution, rngB.child(`init-zone-${i}`), range);
      // Copy only this band's own columns, even though createGrayScottState
      // already confines patch centers to `range` -- a patch's radius
      // could in principle nudge a couple of cells past the boundary,
      // and we want zones to start from a genuinely clean cut, not an
      // approximate one.
      for (let y = 0; y < resolution; y++) {
        for (let x = range.min; x < range.max; x++) {
          const idx = y * resolution + x;
          systemA.u[idx] = zoneA.u[idx] ?? 1;
          systemA.v[idx] = zoneA.v[idx] ?? 0;
          systemB.u[idx] = zoneB.u[idx] ?? 1;
          systemB.v[idx] = zoneB.v[idx] ?? 0;
        }
      }
    });
  } else {
    systemA = createGrayScottState(resolution, rngA.child("init"));
    systemB = createGrayScottState(resolution, rngB.child("init"));
  }
  const mutual = options.mutualCoupling ?? false;
  const interferenceKind = options.interferenceKind ?? "feed";
  const satellite = options.satellite;
  const impacts = options.asteroidImpacts
    ? scheduleAsteroidImpacts(options.rng.child("asteroids"), steps, resolution, options.asteroidImpacts)
    : [];
  let nextImpactIndex = 0;

  for (let t = 0; t < steps; t++) {
    const satelliteField = satellite ? buildSatelliteField(resolution, t, satellite) : undefined;
    // Mutual coupling uses System B's field from BEFORE this iteration's
    // update (its state at the end of the previous iteration, or its
    // initial state on t=0) -- a real feedback loop needs each side
    // reacting to genuinely prior information about the other, not to a
    // value computed later in the same tick.
    stepAWithInterference(systemA, paramsA, systemB, mutual, interferenceKind, t, satelliteField, satellite?.strength);
    // System B reacts to A's just-updated energy field -- real coupling
    // computed fresh each step, not an independent field compared after
    // the fact. This direction is unconditional: it's the production
    // one-way coupling, and stays active under mutual coupling too.
    step(systemB, paramsB, {
      feedModulation: systemA.v,
      couplingStrength: COUPLING_STRENGTH,
    });
    // Asteroid impacts land directly on System A's state, after the
    // normal dynamics for this tick -- a one-off external shock, not a
    // parameter perturbation like the interference mechanisms above.
    while (nextImpactIndex < impacts.length && impacts[nextImpactIndex]!.tick === t) {
      applyAsteroidImpact(systemA, impacts[nextImpactIndex]!);
      nextImpactIndex++;
    }
    // Dispersal lands on BOTH systems at once (unlike an asteroid
    // impact), and only once: a single colonization event, not a
    // repeating schedule.
    if (options.dispersalEvent && t === options.dispersalEvent.tick) {
      applyDispersalEvent(systemA, systemB, options.rng.child("dispersal"), options.dispersalEvent);
    }
  }

  const channels: Record<FieldChannelName, Float64Array> = {
    density: systemA.u,
    energy: systemA.v,
    cohesion: systemB.u,
    volatility: systemB.v,
  };

  const early = computeFrictionField(channels, resolution);
  const regions = early.threshold === null ? [] : findGlobRegions(early.friction, early.threshold, resolution);

  // Keep simulating past the detection point purely to test whether
  // each region persists. Note this does NOT mutate `channels`: step()
  // replaces state.u/state.v with new arrays rather than writing into
  // the existing ones, so the references captured above stay frozen at
  // the detection-time snapshot while systemA/systemB move on.
  for (let t = 0; t < PERSISTENCE_CHECK_STEPS; t++) {
    stepAWithInterference(systemA, paramsA, systemB, mutual, interferenceKind, steps + t);
    step(systemB, paramsB, {
      feedModulation: systemA.v,
      couplingStrength: COUPLING_STRENGTH,
    });
  }
  const laterChannels: Record<FieldChannelName, Float64Array> = {
    density: systemA.u,
    energy: systemA.v,
    cohesion: systemB.u,
    volatility: systemB.v,
  };
  const later = computeFrictionField(laterChannels, resolution);

  const globs = regions.map((cells, index) =>
    summarizeGlob(index, cells, channels, early.stats, resolution, later),
  );

  const live = options.keepLive
    ? makeLiveField(systemA, paramsA, systemB, paramsB, mutual, interferenceKind, steps + PERSISTENCE_CHECK_STEPS)
    : undefined;

  return { world: options.world, resolution, channels, globs, ...(live ? { live } : {}) };
}

interface ChannelStats {
  readonly mean: number;
  readonly std: number;
}

function computeStats(field: Float64Array): ChannelStats {
  const n = field.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += field[i] ?? 0;
  const mean = sum / n;

  let squaredDiffSum = 0;
  for (let i = 0; i < n; i++) {
    const diff = (field[i] ?? 0) - mean;
    squaredDiffSum += diff * diff;
  }
  const std = Math.sqrt(squaredDiffSum / n);

  return { mean, std };
}

function zScore(channels: Record<FieldChannelName, Float64Array>, stats: Record<FieldChannelName, ChannelStats>, channel: FieldChannelName, i: number): number {
  const { mean, std } = stats[channel];
  if (std < 1e-9) return 0;
  const value = channels[channel][i] ?? 0;
  return (value - mean) / std;
}

/** Only the four *cross-system* channel pairs: (density,cohesion),
 * (density,volatility), (energy,cohesion), (energy,volatility).
 * Deliberately excludes (density,energy) and (cohesion,volatility) --
 * those are the U/V pair *within* one Gray-Scott system, which are
 * always strongly anti-correlated simply because U is depleted where
 * V is produced. That's a trivial property of one reaction, not
 * friction *between* the two systems, and including it would drown
 * out the real cross-system signal with a large, uninteresting
 * same-system anti-correlation. */
const CROSS_SYSTEM_PAIRS: ReadonlyArray<readonly [FieldChannelName, FieldChannelName]> = [
  ["density", "cohesion"],
  ["density", "volatility"],
  ["energy", "cohesion"],
  ["energy", "volatility"],
];

interface FrictionField {
  readonly friction: Float64Array;
  readonly stats: Record<FieldChannelName, ChannelStats>;
  /** null when the field has no real spatial variation (degenerate —
   * see MIN_FRICTION_STD) and no threshold can meaningfully apply. */
  readonly threshold: number | null;
}

/**
 * Friction is the average z-scored correlation across the four
 * cross-system channel pairs: where System A's channels and System B's
 * channels deviate from their grid-wide means in a consistent way,
 * that's friction -- a real effect of B's feed rate being modulated by
 * A's energy field each step, not an invented comparison between
 * independently-generated fields. The threshold is adaptive (mean + k
 * std of the friction field itself) so it self-calibrates to whatever
 * correlation strength this particular world's coupling produced,
 * rather than assuming one fixed magnitude applies to every world.
 */
function computeFrictionField(
  channels: Record<FieldChannelName, Float64Array>,
  resolution: number,
): FrictionField {
  const size = resolution * resolution;
  const stats = {} as Record<FieldChannelName, ChannelStats>;
  for (const channel of CHANNELS) {
    stats[channel] = computeStats(channels[channel]);
  }

  const friction = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    let reinforcement = 0;
    for (const [channelA, channelB] of CROSS_SYSTEM_PAIRS) {
      reinforcement += zScore(channels, stats, channelA, i) * zScore(channels, stats, channelB, i);
    }
    friction[i] = reinforcement / CROSS_SYSTEM_PAIRS.length;
  }

  const frictionStats = computeStats(friction);
  if (frictionStats.std < MIN_FRICTION_STD) {
    // The friction field has no real spatial variation -- one or both
    // systems decayed to flat rather than sustaining a pattern. No
    // threshold can meaningfully separate "glob" from "not glob" here.
    return { friction, stats, threshold: null };
  }
  const threshold = frictionStats.mean + FRICTION_STD_MULTIPLIER * frictionStats.std;
  return { friction, stats, threshold };
}

function findGlobRegions(
  friction: Float64Array,
  threshold: number,
  resolution: number,
): number[][] {
  const size = resolution * resolution;
  const visited = new Uint8Array(size);
  const regions: number[][] = [];

  for (let start = 0; start < size; start++) {
    if (visited[start] === 1) continue;
    if ((friction[start] ?? 0) < threshold) continue;

    const cells = floodFillRegion(friction, visited, resolution, start, threshold);
    if (cells.length > 0) regions.push(cells);
  }

  return regions;
}

function floodFillRegion(
  friction: Float64Array,
  visited: Uint8Array,
  resolution: number,
  start: number,
  threshold: number,
): number[] {
  const stack: number[] = [start];
  visited[start] = 1;
  const cells: number[] = [];

  while (stack.length > 0) {
    const cell = stack.pop();
    if (cell === undefined) break;
    cells.push(cell);

    const x = cell % resolution;
    const y = Math.floor(cell / resolution);
    const neighbors: ReadonlyArray<readonly [number, number]> = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];

    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= resolution || ny >= resolution) continue;
      const ni = ny * resolution + nx;
      if (visited[ni] === 1) continue;
      if ((friction[ni] ?? 0) < threshold) continue;
      visited[ni] = 1;
      stack.push(ni);
    }
  }

  return cells;
}

/**
 * Stability = persistence: the fraction of this glob's cells that are
 * STILL above a (freshly re-adaptive) friction threshold after
 * PERSISTENCE_CHECK_STEPS more timesteps. 1.0 means the entire region
 * survived unchanged; 0.0 means it fully dissolved (or the whole field
 * degenerated by then -- see MIN_FRICTION_STD). This is a dynamical
 * property of the simulation, not a statistic computed from a single
 * snapshot.
 */
function computePersistence(cells: readonly number[], later: FrictionField): number {
  if (later.threshold === null) return 0;
  const threshold = later.threshold;
  let survived = 0;
  for (const cell of cells) {
    if ((later.friction[cell] ?? 0) >= threshold) survived++;
  }
  return survived / cells.length;
}

function summarizeGlob(
  id: number,
  cells: readonly number[],
  channels: Record<FieldChannelName, Float64Array>,
  stats: Record<FieldChannelName, ChannelStats>,
  resolution: number,
  later: FrictionField,
): IndividuatedGlob {
  let sumX = 0;
  let sumY = 0;
  const channelZMagnitudeTotals: Record<FieldChannelName, number> = {
    density: 0,
    energy: 0,
    cohesion: 0,
    volatility: 0,
  };

  for (const cell of cells) {
    const x = cell % resolution;
    const y = Math.floor(cell / resolution);
    sumX += x;
    sumY += y;
    for (const channel of CHANNELS) {
      channelZMagnitudeTotals[channel] += Math.abs(zScore(channels, stats, channel, cell));
    }
  }

  const n = cells.length;

  let dominantChannel: FieldChannelName = CHANNELS[0] ?? "density";
  let dominantMagnitude = -Infinity;
  for (const channel of CHANNELS) {
    const magnitude = channelZMagnitudeTotals[channel];
    if (magnitude > dominantMagnitude) {
      dominantMagnitude = magnitude;
      dominantChannel = channel;
    }
  }

  return {
    id,
    centroidX: sumX / n,
    centroidY: sumY / n,
    size: n,
    dominantChannel,
    stability: computePersistence(cells, later),
  };
}

export interface IndividuationResult {
  readonly globs: IndividuatedGlob[];
}

/**
 * Runs the exact same detection pipeline generateOriginField's tail
 * uses (friction -> region-finding -> persistence-weighted summary),
 * but on channel grids the caller supplies directly, rather than ones
 * this module just finished simulating. This is what would let another
 * module ask "what real structure, if any, individuates out of this
 * derived grid?" using the identical z-scored cross-system-friction
 * criterion a whole world is judged by, instead of a second, parallel
 * definition of "glob" that could silently diverge from this one. (See
 * DEFAULT_SIMULATION_STEPS's comment above for the attempt that
 * motivated exporting this.)
 *
 * `channels` is the detection-time snapshot; `laterChannels` is the same
 * grid's state after the caller has advanced it PERSISTENCE_CHECK_STEPS
 * (or however many steps it chooses) further, used only for the
 * stability/persistence score -- the caller owns its own state and
 * stepping, this function only re-runs the glob-finding criterion
 * itself on both snapshots.
 */
export function individuateChannels(
  channels: Record<FieldChannelName, Float64Array>,
  laterChannels: Record<FieldChannelName, Float64Array>,
  resolution: number,
): IndividuationResult {
  const early = computeFrictionField(channels, resolution);
  const regions = early.threshold === null ? [] : findGlobRegions(early.friction, early.threshold, resolution);
  const later = computeFrictionField(laterChannels, resolution);
  const globs = regions.map((cells, index) => summarizeGlob(index, cells, channels, early.stats, resolution, later));
  return { globs };
}

/** One already-generated field's own data, as needed to merge it into
 * another -- not the full GeneratedOriginField (globs/live aren't
 * meaningful inputs to a merge), just resolution-matched channels, the
 * exact GrayScottParams that produced them (NOT re-derived; the caller
 * must have the real params it used to generate this field, the same
 * way generateOriginField itself does internally -- re-deriving from a
 * seed would only be correct if the caller passed the identical rng
 * path, which this function has no way to verify), and a mass weight. */
export interface MergeableField {
  readonly channels: Record<FieldChannelName, Float64Array>;
  readonly paramsA: GrayScottParams;
  readonly paramsB: GrayScottParams;
  readonly mass: number;
}

export interface MergeOriginFieldsOptions {
  readonly resolution: number;
  readonly a: MergeableField;
  readonly b: MergeableField;
  readonly mutualCoupling?: boolean;
  readonly interferenceKind?: "feed" | "kill" | "diffusion" | "pulsedFeed";
  /** How many real Gray-Scott steps to run the blended field forward
   * before reading it off -- analogous to generateOriginField's own
   * `steps`. Unlike a fresh world, a merge's blended starting state is
   * not freshly-seeded-then-settled; it's two already-settled worlds
   * averaged together, an unprecedented starting condition this
   * project has not characterized before, so there is no principled
   * default yet -- the caller must choose one and this is flagged, not
   * silently defaulted to DEFAULT_SIMULATION_STEPS (which is tuned for
   * fresh sparse seeding, a different regime entirely; see
   * DEFAULT_SIMULATION_STEPS's own doc comment and the "IAS-grounded
   * reproduction: three failed designs" entry in docs/ARCHITECTURE.md
   * for the sparse-crop version of this same class of problem). */
  readonly steps: number;
}

export interface MergedOriginField {
  readonly resolution: number;
  readonly channels: Record<FieldChannelName, Float64Array>;
  readonly globs: IndividuatedGlob[];
  /** The mass-weighted params actually used to continue the merged
   * field -- NOT a claim that mass-weighted averaging is the physically
   * "correct" way to combine two chemistries' reaction constants; it's
   * the simplest defensible rule available, stated plainly as a choice
   * rather than presented as derived. */
  readonly mergedParams: { readonly paramsA: GrayScottParams; readonly paramsB: GrayScottParams };
}

function blendParams(pa: GrayScottParams, pb: GrayScottParams, wa: number, wb: number): GrayScottParams {
  return {
    feedRate: pa.feedRate * wa + pb.feedRate * wb,
    killRate: pa.killRate * wa + pb.killRate * wb,
    diffusionU: pa.diffusionU * wa + pb.diffusionU * wb,
    diffusionV: pa.diffusionV * wa + pb.diffusionV * wb,
  };
}

function blendField(a: Float64Array, b: Float64Array, wa: number, wb: number): Float64Array {
  const out = new Float64Array(a.length);
  for (let i = 0; i < out.length; i++) out[i] = (a[i] ?? 0) * wa + (b[i] ?? 0) * wb;
  return out;
}

/**
 * Two already-fully-formed worlds' real chemistry, physically merged:
 * mass-weighted-averaged cell-by-cell (both systems' U and V arrays
 * alike) into a single starting grid, mass-weighted-averaged params to
 * continue it under, then the REAL production step()/
 * stepAWithInterference() loop run forward for `options.steps` real
 * timesteps -- not a static blend presented as the answer, an actual
 * re-simulation of what that blended chemistry does next.
 *
 * Architecturally distinct from the three failed sparse-crop splice
 * designs in docs/ARCHITECTURE.md ("IAS-grounded reproduction: three
 * failed designs"): those blended a small disturbed patch into a
 * mostly-flat ambient canvas (sharp-edge or collapse-to-zero failure
 * modes came from that sparseness). This blends two grids that are
 * ALREADY dense with structure everywhere, so neither of those
 * specific failure modes necessarily applies -- but that is a
 * hypothesis to test, not an assumption to build on; this function
 * does the real blend and the real re-simulation, and whether the
 * result individuates real structure or collapses/saturates is for the
 * caller to check via individuateChannels, reported honestly either
 * way, not guaranteed by this function's existence.
 */
export function mergeOriginFields(options: MergeOriginFieldsOptions): MergedOriginField {
  const { resolution, a, b } = options;
  const totalMass = a.mass + b.mass;
  const wa = a.mass / totalMass;
  const wb = b.mass / totalMass;

  const systemA: GrayScottState = {
    resolution,
    u: blendField(a.channels.density, b.channels.density, wa, wb),
    v: blendField(a.channels.energy, b.channels.energy, wa, wb),
  };
  const systemB: GrayScottState = {
    resolution,
    u: blendField(a.channels.cohesion, b.channels.cohesion, wa, wb),
    v: blendField(a.channels.volatility, b.channels.volatility, wa, wb),
  };
  const paramsA = blendParams(a.paramsA, b.paramsA, wa, wb);
  const paramsB = blendParams(a.paramsB, b.paramsB, wa, wb);
  const mutual = options.mutualCoupling ?? false;
  const interferenceKind = options.interferenceKind ?? "feed";

  for (let t = 0; t < options.steps; t++) {
    stepAWithInterference(systemA, paramsA, systemB, mutual, interferenceKind, t);
    step(systemB, paramsB, { feedModulation: systemA.v, couplingStrength: COUPLING_STRENGTH });
  }
  const channels: Record<FieldChannelName, Float64Array> = {
    density: systemA.u,
    energy: systemA.v,
    cohesion: systemB.u,
    volatility: systemB.v,
  };

  for (let t = 0; t < PERSISTENCE_CHECK_STEPS; t++) {
    stepAWithInterference(systemA, paramsA, systemB, mutual, interferenceKind, options.steps + t);
    step(systemB, paramsB, { feedModulation: systemA.v, couplingStrength: COUPLING_STRENGTH });
  }
  const laterChannels: Record<FieldChannelName, Float64Array> = {
    density: systemA.u,
    energy: systemA.v,
    cohesion: systemB.u,
    volatility: systemB.v,
  };

  const { globs } = individuateChannels(channels, laterChannels, resolution);
  return { resolution, channels, globs, mergedParams: { paramsA, paramsB } };
}
