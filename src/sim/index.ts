/**
 * Sim — orchestrates the layers in order (IAS → biology → CAF →
 * language → world/NPC) and owns the root seed. Nothing here is a
 * "god function" with real logic: it just calls each layer's stub in
 * sequence so the pipeline shape exists before any one layer is
 * fleshed out.
 *
 * `createWorld` has two real modes now, not one:
 *  - No `planet` option: the original behavior -- a fresh,
 *    independently generated OriginField, unconnected to any orbital
 *    system. This is still the right choice for a world that isn't
 *    part of a cosmos/chemistry simulation at all.
 *  - A `planet` option: the world's OriginField comes from
 *    `individuatePlanetField` (src/cosmos/planet-field.ts) instead --
 *    a SPECIFIC orbiting planet's own current chemistry, re-
 *    individuated fresh, rather than a decontextualized one-shot roll.
 *    This is the concrete connection point this project's biology/
 *    ladder was missing to the already-built, real, collision-merging
 *    per-planet chemistry in cosmos/chemical-bodies.ts (see
 *    docs/ARCHITECTURE.md, "Bridging a specific planet's real
 *    chemistry into biology").
 *
 * Either way, biology is now actually run (previously this function
 * never touched biology/ at all, despite this module's own header
 * claiming to orchestrate it): `evolveOneRung` is called repeatedly
 * from "substrate" until it stops advancing. This is NOT a tick loop
 * -- every rung-check function in biology/index.ts is a pure,
 * deterministic classifier of a single static OriginField (see that
 * module's own header), so "run it to a fixed point" is the correct,
 * complete evaluation for a one-shot field, not an approximation of
 * one. It terminates by construction: `evolveOneRung`'s rung only ever
 * advances or stays put, and there are finitely many rungs
 * (`BiologicalRung`) -- the iteration cap below is a defensive
 * courtesy against a future bug, not a bound this loop actually needs
 * to terminate.
 */

import { createRng, type RngStream, type Seed } from "@core/rng";
import type { OriginField, WorldId } from "@core/types";
import { evolveOneRung, type BiologyState } from "@biology/index";
import type { ChemicalBody } from "@cosmos/chemical-bodies";
import { individuatePlanetField } from "@cosmos/planet-field";
import { generateOriginField } from "@ias/index";
import { createEmptyWorld, type WorldState } from "@world/index";

/** Generous, not derived from BiologicalRung's actual length on
 * purpose -- importing that length just to size a safety net would
 * couple this loop to biology/index.ts's internals for no real
 * benefit, when the loop already terminates logically on its own (see
 * this module's header comment). */
const MAX_RUNG_ADVANCES = 20;

export interface PlanetOriginOptions {
  readonly body: ChemicalBody;
  /** The orbital tick this individuation happens at -- see
   * individuatePlanetField's own option of the same name. */
  readonly tick: number;
  readonly mutualCoupling?: boolean;
  readonly interferenceKind?: "feed" | "kill" | "diffusion" | "pulsedFeed";
  readonly persistenceCheckSteps?: number;
}

export interface CreateWorldOptions {
  readonly rootSeed: Seed;
  readonly label?: string;
  /** When given, ground this world's OriginField in a specific
   * orbiting planet's own chemistry instead of generating a fresh,
   * unconnected one. See this module's header comment. */
  readonly planet?: PlanetOriginOptions;
}

export interface World {
  readonly world: WorldId;
  readonly originField: OriginField;
  readonly state: WorldState;
  readonly biology: BiologyState;
}

function evolveBiologyFully(originField: OriginField, rng: RngStream): BiologyState {
  let state: BiologyState = { rung: "substrate" };
  for (let i = 0; i < MAX_RUNG_ADVANCES; i++) {
    const next = evolveOneRung(state, { originField, rng });
    if (next.rung === state.rung) break;
    state = next;
  }
  return state;
}

export function createWorld(options: CreateWorldOptions): World {
  const world: WorldId = options.label === undefined ? { rootSeed: options.rootSeed } : { rootSeed: options.rootSeed, label: options.label };
  const rng = createRng(options.rootSeed);

  const originField: OriginField = options.planet
    ? individuatePlanetField(options.planet.body, {
        world,
        tick: options.planet.tick,
        ...(options.planet.mutualCoupling !== undefined ? { mutualCoupling: options.planet.mutualCoupling } : {}),
        ...(options.planet.interferenceKind !== undefined ? { interferenceKind: options.planet.interferenceKind } : {}),
        ...(options.planet.persistenceCheckSteps !== undefined
          ? { persistenceCheckSteps: options.planet.persistenceCheckSteps }
          : {}),
      })
    : generateOriginField({ world, rng: rng.child("ias") });

  const state = createEmptyWorld(world);
  const biology = evolveBiologyFully(originField, rng.child("biology"));

  return { world, originField, state, biology };
}
