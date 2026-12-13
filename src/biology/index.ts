/**
 * Biology — the evolutionary ladder from the physical substrate up
 * through LUCA, LECA, multicellular life, sexual reproduction, and
 * sapience.
 *
 * Design intent: reverse-engineer this ladder in rungs, with "midpoint"
 * steps found recursively between any two rungs that don't bootstrap
 * cleanly, rather than hand-authoring species. A world is only valid
 * if a sapient, story-telling lineage emerges from it without being
 * pushed there by a sapience-specific telos.
 *
 * Not implemented yet — stub only.
 */

import type { OriginField } from "@core/types";
import type { RngStream } from "@core/rng";

export type BiologicalRung =
  | "substrate"
  | "luca"
  | "leca"
  | "multicellular"
  | "sexual-reproduction"
  | "sapience";

export interface BiologyState {
  readonly rung: BiologicalRung;
}

export interface EvolveOptions {
  readonly originField: OriginField;
  readonly rng: RngStream;
}

/** Placeholder — will step biology forward one rung at a time. */
export function evolveOneRung(
  current: BiologyState,
  _options: EvolveOptions,
): BiologyState {
  return current;
}
