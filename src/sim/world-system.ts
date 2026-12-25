/**
 * World system — advances a real multi-planet orbital/chemistry system
 * one real tick at a time (`stepChemicalSystem`, reused unchanged, not
 * reimplemented) and keeps each planet's own `World` (OriginField +
 * evaluated biology) in step with it. This is the piece createWorld's
 * planet path (see ./index.ts and docs/ARCHITECTURE.md, "Wiring the
 * bridge in") was missing: a world was only ever evaluated once, at
 * creation, against whichever field it was given. This lets a planet's
 * biology actually track its real orbital/chemistry history as that
 * history unfolds, tick by tick and merge by merge.
 *
 * The key fact this design rests on, confirmed by reading
 * `stepChemicalSystem`'s own body (chemical-bodies.ts): a planet's
 * chemistry does NOT change on an ordinary orbital tick --
 * `stepOrbits` only moves position/velocity; chemistry is looked up
 * and reattached completely unchanged. The ONLY event that changes a
 * planet's chemistry is a merge (`mergeChemicalBodies` ->
 * `mergeOriginFields`, genuinely re-simulated forward). Since
 * `individuatePlanetField` is a pure function of a body's current
 * chemistry (plus fixed options), re-individuating every planet on
 * every tick would recompute the SAME answer for every planet that
 * didn't just merge -- not more correctness, just wasted work (a real
 * cost here: individuation steps a Gray-Scott field forward hundreds
 * of times). So this module only (re-)computes a planet's `World`:
 *  - once, at genesis (`createWorldSystem`, for every starting body)
 *  - again, for a merge's surviving combined body (its chemistry
 *    genuinely changed)
 * and otherwise carries the previous tick's `World` forward completely
 * unchanged for any body untouched by a merge this tick -- exactly
 * mirroring what the underlying chemistry itself does.
 *
 * No "star" is special-cased, unlike chemistry/index.ts's own
 * stepChemistrySimulation (which tracks star-id-survives-merge as a
 * consequence of ITS specific, hardcoded mass gap between star and
 * planets). This module makes no such assumption -- every body is
 * tracked uniformly by current id, so it stays correct for any body
 * set, including ones with no single dominant mass.
 */

import type { Seed } from "@core/rng";
import {
  stepChemicalSystem,
  type ChemicalBody,
  type MergeChemicalBodiesOptions,
  type MergeEvent,
} from "@cosmos/chemical-bodies";
import type { OrbitStepOptions } from "@cosmos/index";
import { createWorld, type PlanetOriginOptions, type World } from "./index";

export interface WorldSystemOptions {
  readonly orbit?: OrbitStepOptions;
  /** Forwarded to stepChemicalSystem's own merge options -- no default
   * for resolution/chemistryMergeSteps, same as mergeChemicalBodies
   * itself: both are real open choices this module has no basis to
   * invent one for (see mergeOriginFields's own `steps` doc comment). */
  readonly merge: MergeChemicalBodiesOptions;
  /** Forwarded to individuatePlanetField for every (re-)individuation
   * this module performs -- the same assumption createWorld's planet
   * path already requires the caller to state explicitly, applied
   * uniformly across every planet in this system rather than per-body,
   * since nothing here has a reason to vary it planet by planet. */
  readonly planetField?: Pick<PlanetOriginOptions, "mutualCoupling" | "interferenceKind" | "persistenceCheckSteps">;
}

export interface WorldSystemState {
  readonly tick: number;
  readonly bodies: readonly ChemicalBody[];
  /** Every real merge that has ever happened in this system, in order
   * -- appended to, never rewritten, the same append-only discipline
   * docs/ARCHITECTURE.md itself follows. */
  readonly mergeLog: readonly MergeEvent[];
  /** Keyed by current body id. Every id in `bodies` has an entry here;
   * no other ids do (an id that stopped existing, absorbed into a
   * merge, has its entry removed, not left stale). */
  readonly worlds: ReadonlyMap<number, World>;
}

function worldFor(body: ChemicalBody, tick: number, options: WorldSystemOptions): World {
  const field = options.planetField;
  return createWorld({
    rootSeed: body.id as Seed,
    label: `planet-${body.id}`,
    planet: {
      body,
      tick,
      ...(field?.mutualCoupling !== undefined ? { mutualCoupling: field.mutualCoupling } : {}),
      ...(field?.interferenceKind !== undefined ? { interferenceKind: field.interferenceKind } : {}),
      ...(field?.persistenceCheckSteps !== undefined ? { persistenceCheckSteps: field.persistenceCheckSteps } : {}),
    },
  });
}

/** Builds the starting state: every given body gets a freshly
 * individuated World at tick 0. */
export function createWorldSystem(bodies: readonly ChemicalBody[], options: WorldSystemOptions): WorldSystemState {
  const worlds = new Map<number, World>();
  for (const body of bodies) {
    worlds.set(body.id, worldFor(body, 0, options));
  }
  return { tick: 0, bodies, mergeLog: [], worlds };
}

/** Advances the system one real tick: steps orbits and chemistry
 * (stepChemicalSystem, handling any number of simultaneous or
 * cascading merges within the tick exactly as that function already
 * does), appends every real merge to mergeLog, and brings `worlds` into
 * step -- recomputing only what the chemistry itself actually changed. */
export function stepWorldSystem(state: WorldSystemState, options: WorldSystemOptions): WorldSystemState {
  const events: MergeEvent[] = [];
  const after = stepChemicalSystem(state.bodies, options.orbit ?? {}, options.merge, (event) => events.push(event));
  const tick = state.tick + 1;

  const worlds = new Map(state.worlds);
  for (const event of events) {
    // Both parents stop existing as separate bodies this tick -- their
    // entries are removed unconditionally. The survivor (event.combined)
    // keeps one parent's id (mergeChemicalBodies's own stated
    // convention), so this can also remove an entry that gets
    // immediately recreated below under the same id; that's correct,
    // not redundant -- the chemistry behind that id genuinely changed.
    worlds.delete(event.a.id);
    worlds.delete(event.b.id);
  }
  for (const body of after) {
    // Any id not already carried forward in `worlds` can only be a
    // merge survivor (the only way an id can appear that wasn't
    // already tracked) -- recompute it fresh. Everything else keeps
    // its previous World completely unchanged: its chemistry didn't
    // change, so re-individuating would only recompute the same
    // answer at real cost.
    if (!worlds.has(body.id)) {
      worlds.set(body.id, worldFor(body, tick, options));
    }
  }

  return { tick, bodies: after, mergeLog: [...state.mergeLog, ...events], worlds };
}
