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
 * First real increment (see disposition.ts): an Npc can now be built
 * FROM a real biology-layer Organism, carrying a genuinely computed
 * Disposition (fear of death + which drive currently dominates) rather
 * than an empty stub. `createNpc` is kept as-is for callers with no
 * organism to ground one in (tests, or a future world-generation step
 * before any organism exists yet) -- it is not deprecated, just the
 * ungrounded case, the same way every rung elsewhere in this project
 * leaves "doesn't qualify" as a valid, un-special-cased outcome.
 *
 * Testimony, daily behavior beyond a no-op `simulateDay`, and
 * everything else this module's header describes remain stub only.
 */

import type { RngStream } from "@core/rng";
import {
  createEmptyBraid,
  createEmptyKnot,
  createEmptyLens,
} from "@knot/index";
import type { Npc } from "@core/types";
import type { Drive } from "@biology/drives";
import type { TrackedOrganism } from "@biology/metabolism";
import { computeDisposition, type Disposition } from "./disposition";

export function createNpc(id: string): Npc {
  return {
    id,
    knot: createEmptyKnot(id),
    braid: createEmptyBraid(id),
    lens: createEmptyLens(id),
  };
}

/** An Npc actually grounded in a real biology-layer organism, carrying
 * a real Disposition rather than none. Everything else about it (its
 * knot/braid/lens) is exactly what `createNpc` already builds -- this
 * is additive, not a replacement shape. */
export interface GroundedNpc extends Npc {
  readonly disposition: Disposition;
}

/**
 * Builds an Npc from a real organism this world's biology layer
 * already tracked, plus that organism's already-computed Drive (see
 * drives.ts's `computeDrive` -- callers pass it in rather than this
 * function recomputing it, since computing a Drive needs the field and
 * lecaCandidates this module has no reason to also depend on).
 */
export function createNpcFromOrganism(id: string, organism: TrackedOrganism, drive: Drive): GroundedNpc {
  return {
    ...createNpc(id),
    disposition: computeDisposition(organism, drive),
  };
}

export interface SimulateDayOptions {
  readonly rng: RngStream;
}

/** Placeholder — will run one in-world day of an NPC's small deeds. */
export function simulateDay(npc: Npc, _options: SimulateDayOptions): Npc {
  return npc;
}
