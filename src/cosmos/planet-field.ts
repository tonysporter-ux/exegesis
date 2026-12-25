/**
 * Planet field — turns a ChemicalBody's CURRENT chemistry into a real,
 * freshly individuated OriginField: the exact shape biology/'s rung
 * functions already consume (luca.ts, leca.ts, multicellular.ts, ...).
 * This is the concrete missing link for the user's own stated design
 * (see chemical-bodies.ts's header): once planets have distinct,
 * dynamically-merging chemistries, a world's biology -- and everything
 * built on top of it -- should be able to emerge from a SPECIFIC
 * planet's own chemistry, not a fresh, unrelated field generated from
 * scratch.
 *
 * Why this doesn't already exist: `ChemicalBody.chemistry` is typed as
 * `MergeableField` ({channels, paramsA, paramsB, mass}) -- deliberately
 * stripped of `globs`/`world`/`live`, since those aren't meaningful
 * MERGE inputs (`mergeOriginFields`'s own doc comment says so
 * explicitly). Every time a planet is generated (`generateOriginField`)
 * or merged (`mergeOriginFields`), its globs ARE computed internally,
 * but then thrown away the moment the result is narrowed down to a
 * bare `ChemicalBody` for orbital bookkeeping -- because nothing
 * downstream needed them again until now.
 *
 * Rather than try to carry stale globs forward across however many
 * orbital ticks and merges have happened since a planet's chemistry
 * was last individuated, this RE-individuates fresh, right now,
 * against the planet's actual current channels -- which is also the
 * more honest choice: globs should reflect what a planet's chemistry
 * IS today, not a cached snapshot from whenever it last happened to be
 * merged.
 *
 * Reuses the exact same pipeline `generateOriginField`'s own tail
 * already uses (step forward PERSISTENCE_CHECK_STEPS, then
 * `individuateChannels` -- the identical exported function that exists
 * specifically so no second, parallel definition of "glob" can
 * silently diverge from the one a freshly generated world is judged
 * by). The only new code here is reconstructing a steppable
 * GrayScottState pair from a MergeableField's flat channels (the
 * `density`/`energy` <-> systemA.u/v and `cohesion`/`volatility` <->
 * systemB.u/v mapping is `generateOriginField`'s own documented
 * convention, read directly off its channel-assignment lines, not
 * reinvented here) and driving the identical step functions forward.
 */

import type { Seed } from "@core/rng";
import type { OriginField } from "@core/types";
import {
  COUPLING_STRENGTH,
  PERSISTENCE_CHECK_STEPS,
  individuateChannels,
  stepAWithInterference,
} from "@ias/index";
import { step, type GrayScottState } from "@ias/reaction-diffusion";
import type { ChemicalBody } from "./chemical-bodies";

export interface IndividuatePlanetFieldOptions {
  /** Labels the resulting OriginField's `world` -- NOT used to re-derive
   * or perturb the chemistry itself. The stepping this function does is
   * fully deterministic from the body's own current channels and
   * params; no new randomness enters anywhere in this module. */
  readonly world: { readonly rootSeed: Seed; readonly label?: string };
  /** The orbital tick this is being individuated at, used only to seed
   * `stepAWithInterference`'s own `t` argument (relevant for its
   * "pulsedFeed" interference kind) so a pulsed planet's phase stays
   * consistent with the system's real tick count rather than always
   * restarting from t=0. */
  readonly tick: number;
  /** Same meaning and same default (false) as `generateOriginField`'s
   * own option. This project's one existing caller
   * (`chemistry/index.ts`'s `generateChemistry`) never sets mutual
   * coupling or a non-default interference kind when first generating
   * a planet, so every planet built so far was generated under these
   * defaults -- but a future caller that DID use different settings to
   * generate a planet must say so here, rather than this function
   * silently assuming the default and continuing the dynamics wrong. */
  readonly mutualCoupling?: boolean;
  readonly interferenceKind?: "feed" | "kill" | "diffusion" | "pulsedFeed";
  /** Defaults to ias/index.ts's own PERSISTENCE_CHECK_STEPS -- the
   * identical constant a freshly generated world is judged by, so a
   * planet re-individuated here is held to the same bar, not an
   * invented different one. Exposed for tests (and any future caller
   * that wants a cheaper check) rather than hardcoded. */
  readonly persistenceCheckSteps?: number;
}

/** channels.density holds flat Float64Arrays; every one of this
 * project's planets is square by construction (generateOriginField /
 * mergeOriginFields always produce `resolution * resolution` grids) --
 * this recovers that resolution directly from the array itself, rather
 * than requiring a caller to separately track and pass a resolution
 * that could drift out of sync with the actual data. */
function resolutionOf(channel: Float64Array): number {
  const resolution = Math.round(Math.sqrt(channel.length));
  if (resolution * resolution !== channel.length) {
    throw new Error(
      `individuatePlanetField: channel length ${channel.length} is not a perfect square -- not a valid resolution x resolution grid.`,
    );
  }
  return resolution;
}

export function individuatePlanetField(body: ChemicalBody, options: IndividuatePlanetFieldOptions): OriginField {
  const { chemistry } = body;
  const resolution = resolutionOf(chemistry.channels.density);

  // Copied (Float64Array.from), not aliased: this function must never
  // mutate the body's own chemistry out from under the caller, who may
  // still be using it for orbital bookkeeping or a future merge.
  const systemA: GrayScottState = {
    resolution,
    u: Float64Array.from(chemistry.channels.density),
    v: Float64Array.from(chemistry.channels.energy),
  };
  const systemB: GrayScottState = {
    resolution,
    u: Float64Array.from(chemistry.channels.cohesion),
    v: Float64Array.from(chemistry.channels.volatility),
  };

  const mutual = options.mutualCoupling ?? false;
  const interferenceKind = options.interferenceKind ?? "feed";
  const persistenceCheckSteps = options.persistenceCheckSteps ?? PERSISTENCE_CHECK_STEPS;

  // Captured by reference, not copied again: step()/stepAWithInterference
  // both reassign state.u/state.v to brand-new arrays on every call
  // (see reaction-diffusion.ts's step(): `state.u = clamp01(nextU)`)
  // rather than writing into the existing ones -- the same invariant
  // generateOriginField's own early/later split already relies on. So
  // these references stay frozen at today's snapshot while systemA/
  // systemB move on underneath them.
  const channels = {
    density: systemA.u,
    energy: systemA.v,
    cohesion: systemB.u,
    volatility: systemB.v,
  };

  for (let t = 0; t < persistenceCheckSteps; t++) {
    stepAWithInterference(systemA, chemistry.paramsA, systemB, mutual, interferenceKind, options.tick + t);
    step(systemB, chemistry.paramsB, { feedModulation: systemA.v, couplingStrength: COUPLING_STRENGTH });
  }

  const laterChannels = {
    density: systemA.u,
    energy: systemA.v,
    cohesion: systemB.u,
    volatility: systemB.v,
  };

  const { globs } = individuateChannels(channels, laterChannels, resolution);

  return { world: options.world, resolution, channels, globs };
}
