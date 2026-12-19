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
 * Five rungs are implemented: substrate -> LUCA (luca.ts),
 * LUCA -> LECA (leca.ts), LECA -> multicellular (multicellular.ts),
 * multicellular -> sexual-reproduction (sexual-reproduction.ts), and
 * sexual-reproduction -> sapience (sapience.ts) -- see those files for
 * the actual criteria and their justification. Sapience is the last
 * rung with a real criterion today; anything a future rung past it
 * would need (cognition, communication, culture) is not yet designed
 * and has no stub here, since there is nothing past "sapience" in
 * BiologicalRung to stub.
 */

import type { OriginField } from "@core/types";
import type { RngStream } from "@core/rng";
import { findLucaCandidateNiches } from "./luca";
import { findLecaCandidateNiches } from "./leca";
import { findMulticellularCandidateGroups } from "./multicellular";
import { findSexualReproductionCandidates } from "./sexual-reproduction";
import { checkSapience } from "./sapience";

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

/** The ladder's own real order -- used by @biology/lineage to gate live
 * reproduction on "has this world's biology reached at least
 * sexual-reproduction" without re-deriving or hardcoding a second
 * ordering of the same five rungs this file already defines. */
const RUNG_ORDER: readonly BiologicalRung[] = [
  "substrate",
  "luca",
  "leca",
  "multicellular",
  "sexual-reproduction",
  "sapience",
];

export function rungAtLeast(rung: BiologicalRung, target: BiologicalRung): boolean {
  return RUNG_ORDER.indexOf(rung) >= RUNG_ORDER.indexOf(target);
}

export interface EvolveOptions {
  readonly originField: OriginField;
  readonly rng: RngStream;
}

/**
 * Steps biology forward one rung, where that transition is actually
 * implemented. A world that doesn't satisfy a rung's criteria stays
 * where it is -- that's a valid, expected outcome (see luca.ts), not a
 * failure to route around.
 */
export function evolveOneRung(
  current: BiologyState,
  options: EvolveOptions,
): BiologyState {
  if (current.rung === "substrate") {
    const candidates = findLucaCandidateNiches(options.originField);
    return candidates.length > 0 ? { rung: "luca" } : current;
  }
  if (current.rung === "luca") {
    const candidates = findLecaCandidateNiches(options.originField);
    return candidates.length > 0 ? { rung: "leca" } : current;
  }
  if (current.rung === "leca") {
    const groups = findMulticellularCandidateGroups(options.originField);
    return groups.length > 0 ? { rung: "multicellular" } : current;
  }
  if (current.rung === "multicellular") {
    const candidates = findSexualReproductionCandidates(options.originField);
    return candidates.length > 0 ? { rung: "sexual-reproduction" } : current;
  }
  if (current.rung === "sexual-reproduction") {
    const result = checkSapience(options.originField);
    return result.reached ? { rung: "sapience" } : current;
  }
  // Nothing is past "sapience" in BiologicalRung -- see this file's
  // and sapience.ts's module comments for what a next rung would need
  // and why it isn't designed yet.
  return current;
}
