/**
 * World — terrain, factions, and the gate that decides whether a
 * generated world is "ready" to be played (its civilization must have
 * reached a scored social-complexity threshold, per Turchin/Seshat-style
 * scholarship, before the player is admitted).
 *
 * Not implemented yet — stub only.
 */

import type { Npc, WorldId } from "@core/types";
import type { SiteGraph } from "./sites";

/**
 * `siteGraph`/`siteOf` are the location substrate added in sites.ts (see
 * that module's header for what this is and is not). Both default to
 * "no sites" (`createEmptyWorld`) rather than being required, since most
 * of this project's existing modules (biology, IAS, CAF) have nothing to
 * do with location at all -- only `world/npcLoop.ts`'s conformity pass
 * currently reads them, and it is that caller's job to populate a real
 * `SiteGraph`/residency map before stepping a population that should be
 * site-aware.
 */
export interface WorldState {
  readonly id: WorldId;
  readonly tick: number;
  readonly npcs: readonly Npc[];
  readonly siteGraph: SiteGraph;
  /** Npc id -> resident site id. An Npc absent from this map has no site
   * (treated as siteless by anything that reads it, e.g. npcLoop.ts falls
   * back to its pre-sites "everyone is a neighbor" behavior for them). */
  readonly siteOf: Readonly<Record<string, string>>;
}

export function createEmptyWorld(id: WorldId): WorldState {
  return { id, tick: 0, npcs: [], siteGraph: { sites: [] }, siteOf: {} };
}

/** Placeholder — will score a world's social complexity against a gate. */
export function isWorldReady(_world: WorldState): boolean {
  return false;
}
