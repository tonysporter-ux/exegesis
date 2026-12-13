/**
 * Knot / Braid / Lens — the NPC memory & compression stack.
 *
 * - Knot: the game's objective account of one NPC's interactions
 *   (who, what, when). Other NPCs' testimony may never contradict it;
 *   subjective experience of the same event can still diverge.
 * - Braid: the NPC's own subjective conceptual framework built from
 *   their knot — fuzzy, multi-object concept constellations, not
 *   fixed definitions.
 * - Lens: the accumulated interpretive film (from disposition +
 *   braid + major life events) through which the NPC narrates
 *   everything — can shift gradually or snap radically under trauma,
 *   puberty, addiction, etc.
 *
 * Not implemented yet — stub only.
 */

import type { Braid, Knot, KnotEvent, Lens } from "@core/types";

export function createEmptyKnot(npcId: string): Knot {
  return { npcId, events: [] };
}

export function recordEvent(knot: Knot, event: KnotEvent): Knot {
  return { ...knot, events: [...knot.events, event] };
}

export function createEmptyBraid(npcId: string): Braid {
  return { npcId };
}

export function createEmptyLens(npcId: string): Lens {
  return { npcId };
}
