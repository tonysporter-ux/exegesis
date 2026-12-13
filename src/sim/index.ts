/**
 * Sim — orchestrates the layers in order (IAS → biology → CAF →
 * language → world/NPC) and owns the root seed. Nothing here is a
 * "god function" with real logic: it just calls each layer's stub in
 * sequence so the pipeline shape exists before any one layer is
 * fleshed out.
 */

import { createRng, type Seed } from "@core/rng";
import type { WorldId } from "@core/types";
import { generateOriginField } from "@ias/index";
import { createEmptyWorld } from "@world/index";

export function createWorld(rootSeed: Seed, label?: string) {
  const world: WorldId = label === undefined ? { rootSeed } : { rootSeed, label };
  const rng = createRng(rootSeed);

  const originField = generateOriginField({
    world,
    rng: rng.child("ias"),
  });

  const state = createEmptyWorld(world);

  return { world, originField, state };
}
