/**
 * CAF — Cultural Atomic Frameworks: the "genetic" domains culture
 * breaks down into (phonemes, signs, architecture, clothing, tools,
 * pathways, possibly more). Each domain is its own evolutionary tree
 * with a causal chain of morphologies, individuated by posit → plot →
 * revise against the IAS and the world's teleological points — never
 * assigned from a fixed list.
 *
 * Not implemented yet — stub only.
 */

import type { CafDomain } from "@core/types";
import type { RngStream } from "@core/rng";

export interface CafNode {
  readonly domain: CafDomain;
  readonly generation: number;
}

export interface PositCafOptions {
  readonly domain: CafDomain;
  readonly rng: RngStream;
}

/** Placeholder — will posit the first node in a CAF domain's tree. */
export function positCafNode(options: PositCafOptions): CafNode {
  return { domain: options.domain, generation: 0 };
}
