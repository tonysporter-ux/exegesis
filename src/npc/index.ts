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
 * Second real increment: `updateDisposition` connects Disposition to
 * Knot. "~10 small deeds a day" is NOT implemented here, deliberately
 * -- a deed needs something to act on or with (an object, a neighbor,
 * a place), and this project has no location/settlement/object
 * substrate anywhere yet (core/types.ts has no Settlement, Location,
 * or Faction type despite world/index.ts's own header naming them as
 * planned). Inventing ~10 arbitrary daily action-kinds now would mean
 * fabricating both a taxonomy and a substrate with nothing real to
 * ground either in -- exactly the kind of ungrounded mechanism this
 * project has flagged and walked back elsewhere (see leca.ts's
 * EXPERIMENTAL fields). What IS real and available now: Knot's own
 * `recordEvent` (already built, already tested) and Disposition
 * (above) have never been connected. `updateDisposition` re-grounds a
 * GroundedNpc in a fresh organism/drive snapshot and records a real
 * KnotEvent exactly when the npc's own dominant desire changes
 * identity -- the one unambiguous fact available without inventing a
 * magnitude threshold this project has no basis for choosing. This is
 * a real step toward testimony (which this module's header already
 * says must come from the knot/lens stack), not "deeds" under another
 * name.
 *
 * Testimony, daily behavior beyond a no-op `simulateDay`, and
 * everything else this module's header describes remain stub only.
 */

import type { RngStream } from "@core/rng";
import {
  createEmptyBraid,
  createEmptyKnot,
  createEmptyLens,
  recordEvent,
} from "@knot/index";
import type { KnotEvent, Npc } from "@core/types";
import type { Drive } from "@biology/drives";
import type { TrackedOrganism } from "@biology/metabolism";
import { computeDisposition, type Disposition, type DispositionComponentName } from "./disposition";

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

/** `KnotEvent.kind` this module records when an npc's dominant desire
 * changes identity. Exported so other code (and tests) can recognize
 * this specific kind of event rather than matching on a string
 * literal duplicated in two places. */
export const DISPOSITION_SHIFT_EVENT_KIND = "disposition-shift";

export interface DispositionShiftDetail {
  readonly from: DispositionComponentName | undefined;
  readonly to: DispositionComponentName | undefined;
}

/**
 * Re-grounds a GroundedNpc in a fresh organism/drive snapshot (this
 * world's biology layer re-measured at a later tick), always updating
 * `disposition` to the newly computed value. Records a real KnotEvent
 * on the npc's own knot if and only if `dominant`'s NAME actually
 * changed -- not on every call, not on any magnitude threshold. A
 * change from a dominant desire to no dominant desire (or the reverse)
 * counts as a real change too (`undefined` compares by identity like
 * any other value here); two calls that both have no dominant desire,
 * or both keep the same one, record nothing.
 */
export function updateDisposition(npc: GroundedNpc, organism: TrackedOrganism, drive: Drive, at: number): GroundedNpc {
  const next = computeDisposition(organism, drive);
  const previousName = npc.disposition.dominant?.name;
  const nextName = next.dominant?.name;
  if (previousName === nextName) {
    return { ...npc, disposition: next };
  }
  const detail: DispositionShiftDetail = { from: previousName, to: nextName };
  const event: KnotEvent = {
    at,
    kind: DISPOSITION_SHIFT_EVENT_KIND,
    participants: [npc.id],
    detail,
  };
  return {
    ...npc,
    disposition: next,
    knot: recordEvent(npc.knot, event),
  };
}

export interface SimulateDayOptions {
  readonly rng: RngStream;
}

/** Placeholder — will run one in-world day of an NPC's small deeds. */
export function simulateDay(npc: Npc, _options: SimulateDayOptions): Npc {
  return npc;
}
