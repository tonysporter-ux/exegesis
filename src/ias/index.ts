/**
 * IAS — origin-field generation ("big bang" layer).
 *
 * Responsible for producing the pre-physical substrate every other
 * layer individuates out of: interacting tendency/gradient fields
 * ("lava lamp" / Lala process-ontology design) that resolve into
 * discrete physical and biological properties through mutual friction,
 * rather than independently-drawn categories.
 *
 * Open design questions (see project notes, not yet decided in code):
 * - how the "coloured cloud" overlay systems (hydraulic, chemical,
 *   dark-matter-analogue) combine with the base field
 * - how a telos ("any world with competing theories") biases
 *   underdetermined features without hard-scripting an outcome
 *
 * Nothing below is implemented yet — this module exists so later work
 * has a stable import path (`@ias/*`) and a place to land.
 */

import type { RngStream } from "@core/rng";
import type { OriginField, WorldId } from "@core/types";

export interface GenerateOriginFieldOptions {
  readonly world: WorldId;
  readonly rng: RngStream;
}

/** Placeholder — will produce a deterministic OriginField from a seed. */
export function generateOriginField(
  options: GenerateOriginFieldOptions,
): OriginField {
  return { world: options.world };
}
