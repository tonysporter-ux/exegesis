/**
 * World — terrain, factions, and the gate that decides whether a
 * generated world is "ready" to be played (its civilization must have
 * reached a scored social-complexity threshold, per Turchin/Seshat-style
 * scholarship, before the player is admitted).
 *
 * Not implemented yet — stub only.
 */

import type { Npc, WorldId } from "@core/types";

export interface WorldState {
  readonly id: WorldId;
  readonly tick: number;
  readonly npcs: readonly Npc[];
}

export function createEmptyWorld(id: WorldId): WorldState {
  return { id, tick: 0, npcs: [] };
}

/** Placeholder — will score a world's social complexity against a gate. */
export function isWorldReady(_world: WorldState): boolean {
  return false;
}
