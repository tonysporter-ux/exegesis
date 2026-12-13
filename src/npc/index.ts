/**
 * NPC — disposition, testimony, and daily behavior.
 *
 * Each NPC: fixed fear of death driving many motivations, competing
 * desires where one pulls ahead at a time (producing subterfuge and
 * politics), at least ~10 small deeds a day, and testimony driven by
 * what matters to them *now* (mood/desire), never scripted or
 * templated. Testimony content must come from the knot/lens stack,
 * not from a dialogue tree.
 *
 * Not implemented yet — stub only.
 */

import type { RngStream } from "@core/rng";
import {
  createEmptyBraid,
  createEmptyKnot,
  createEmptyLens,
} from "@knot/index";
import type { Npc } from "@core/types";

export function createNpc(id: string): Npc {
  return {
    id,
    knot: createEmptyKnot(id),
    braid: createEmptyBraid(id),
    lens: createEmptyLens(id),
  };
}

export interface SimulateDayOptions {
  readonly rng: RngStream;
}

/** Placeholder — will run one in-world day of an NPC's small deeds. */
export function simulateDay(npc: Npc, _options: SimulateDayOptions): Npc {
  return npc;
}
