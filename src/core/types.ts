/**
 * Shared vocabulary used across every subsystem. Keeping these in one
 * place means "IAS", "CAF", "knot", etc. mean exactly one thing
 * everywhere in the codebase instead of drifting per-module.
 */

import type { Seed } from "./rng";

/** A fully-specified EXEGESIS world, identified by its root seed. */
export interface WorldId {
  readonly rootSeed: Seed;
  readonly label?: string;
}

/**
 * IAS — the origin field a world is generated from: the pre-physical
 * "big bang" layer of interacting gradient/tendency fields that
 * individuate into the physical and biological substrate through
 * mutual friction, before any node (species, geography, culture) is
 * posited on top of it.
 */
export interface OriginField {
  readonly world: WorldId;
  // Populated by the ias module. Left opaque here on purpose — the
  // origin-field representation is still being designed, so other
  // modules should depend only on what ias/index.ts exports, not on
  // the shape of this interface.
}

/**
 * A Cultural Atomic Framework: one "genetic" domain with its own
 * evolutionary tree (phonemes, signs, architecture, clothing, tools,
 * pathways, ...). Every CAF domain is individuated by posit → plot →
 * revise against the IAS and the world's teleology, never assigned
 * from a fixed list.
 */
export type CafDomain =
  | "phoneme"
  | "sign"
  | "architecture"
  | "clothing"
  | "tool"
  | "pathway";

/**
 * Knot — the game's objective record of one NPC's interactions
 * (who, what, when), used for compression and for keeping other NPCs'
 * testimony from contradicting recorded fact.
 */
export interface Knot {
  readonly npcId: string;
  readonly events: readonly KnotEvent[];
}

export interface KnotEvent {
  readonly at: number; // in-world tick/date
  readonly kind: string;
  readonly participants: readonly string[];
  readonly detail: unknown;
}

/**
 * Braid — an NPC's own subjective conceptual framework, built from
 * their knot: fuzzy, multi-object concept constellations (e.g. "table"
 * = its form + who sits there + what's on it), not fixed definitions.
 */
export interface Braid {
  readonly npcId: string;
  // Concept graph shape intentionally left open until the npc/knot
  // modules settle on a representation.
}

/**
 * Lens — the accumulated, growing interpretive film through which an
 * NPC sees and narrates the world: built from disposition, genetics,
 * and the history recorded in their knot/braid.
 */
export interface Lens {
  readonly npcId: string;
}

/** A single NPC's full state. */
export interface Npc {
  readonly id: string;
  readonly knot: Knot;
  readonly braid: Braid;
  readonly lens: Lens;
}
