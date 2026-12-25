/**
 * Disposition — an NPC's first real, grounded motivational read-out.
 *
 * npc/index.ts's own module comment describes what an NPC needs:
 * "fixed fear of death driving many motivations, competing desires
 * where one pulls ahead at a time." This module does NOT invent that
 * psychology from scratch -- both halves already exist, one layer
 * down, as real, already-computed, already-tested facts about an
 * organism:
 *
 *  - "fixed fear of death driving many motivations" is exactly what
 *    metabolism.ts's `hungerMultiplier` already is: a starving
 *    organism's ENTIRE drive gets scaled up (1x at full reserve, 2x at
 *    empty), computed from its own real tracked energy/energyCapacity.
 *    `hungerMultiplier` is defined as `1 + (1 - energyFraction)`, so
 *    `hungerMultiplier(organism) - 1` IS `1 - energyFraction` exactly
 *    -- this reads that existing quantity back out through the one
 *    function metabolism.ts already exports, rather than reimporting
 *    or reimplementing its private `energyFraction` helper.
 *
 *  - "competing desires where one pulls ahead at a time" is exactly
 *    what drives.ts's `Drive.components` already is: sustenance,
 *    integrity, social, and (optionally) light, each independently
 *    inspectable, each with its own `magnitude` -- already built to be
 *    compared against each other.
 *
 * So this module is a thin, honest projection of those two
 * already-computed facts onto an Npc, not a second, independent
 * invented psychology living at a new layer. It adds no new simulation
 * state and no new tunable constants.
 */

import { hungerMultiplier, type TrackedOrganism } from "@biology/metabolism";
import type { Drive, DriveComponent } from "@biology/drives";

export type DispositionComponentName = "sustenance" | "integrity" | "social" | "light";

export interface DominantDesire {
  readonly name: DispositionComponentName;
  readonly component: DriveComponent;
}

export interface Disposition {
  /** 0 (full reserve) .. 1 (empty reserve) -- read directly off
   * metabolism.ts's `hungerMultiplier`, not recomputed. See this
   * module's header comment for the exact algebra. */
  readonly deathFear: number;
  /** Whichever of the organism's own current drive components has the
   * largest magnitude right now. Present-only, same discipline
   * Drive.components itself already uses: a component that isn't
   * computed for this organism (e.g. no real channels -> no
   * `sustenance`; no `lightMetabolism` trait -> no `light`) is simply
   * absent from consideration, never treated as a present zero.
   * undefined only if every present component has magnitude 0 (not
   * reachable today -- integrity and social are always present on any
   * real Drive -- but checked honestly rather than assumed, the same
   * way sapience.ts checks `reached` from a real comparison rather
   * than asserting it must be true). */
  readonly dominant?: DominantDesire;
}

/**
 * Projects one organism's already-computed hunger state and drive
 * onto a Disposition. Pure: reads `organism` and `drive`, computes
 * nothing about the world, mutates neither.
 */
export function computeDisposition(organism: TrackedOrganism, drive: Drive): Disposition {
  const deathFear = hungerMultiplier(organism) - 1;

  const named: DominantDesire[] = [];
  if (drive.components.sustenance) named.push({ name: "sustenance", component: drive.components.sustenance });
  named.push({ name: "integrity", component: drive.components.integrity });
  named.push({ name: "social", component: drive.components.social });
  if (drive.components.light) named.push({ name: "light", component: drive.components.light });

  let dominant: DominantDesire | undefined;
  for (const n of named) {
    if (n.component.magnitude <= 0) continue;
    if (!dominant || n.component.magnitude > dominant.component.magnitude) dominant = n;
  }

  return dominant ? { deathFear, dominant } : { deathFear };
}
