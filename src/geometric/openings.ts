/**
 * Openings -- stage 2 of the chamber/metabolism roadmap (see
 * docs/ARCHITECTURE.md's "ambient regeneration" entry for stage 1 and
 * the roadmap this continues). Reads a circle's existing chord graph
 * (model.ts's own, unchanged) and classifies each site where a chord
 * actually touches the perimeter as an "opening" -- a point where a
 * particle (not yet modeled; see stages 4-5) could cross in or out.
 *
 * This module does not change model.ts or chemical-field.ts, reads
 * their output rather than reimplementing anything, and is not yet
 * wired into the Chemical Field Lab's own tick loop -- geometry only,
 * built and tested against hand-constructed graphs first, same
 * discipline as every other piece of this roadmap: prove the rule
 * works in isolation before making the live population's rarity of
 * multi-chord bodies someone else's problem to debug at the same time.
 *
 * STATED PLAINLY, this is an invented convention, not derived from
 * anything in model.ts's own rules or chemical-field.ts's own
 * economy: the mapping from a site's DEGREE (how many chords touch it
 * -- model.ts's own existing `degree()`, reused, not reimplemented) to
 * an opening's size/shape classification is a deliberately simple
 * starting point, chosen to be the smallest rule that distinguishes
 * "no opening," "one line reaches here" and "several lines converge
 * here" per the user's own description ("different number of lines
 * meeting at that point might change the size or shape of the
 * opening"). It has exactly three non-empty tiers (narrow / wide /
 * complex) rather than one tier per possible degree value (degree can
 * run up to SITES-1=11 in principle) because nothing yet consuming
 * this (no particle shapes, no reactive surfaces -- stages 4-5) gives
 * a reason to distinguish degree 3 from degree 7 more finely than
 * "complex"; this can be revisited once those stages exist and
 * actually need finer distinctions, rather than inventing granularity
 * nothing yet uses.
 */
import { SITES, degree, type Graph } from "./model";

export const OPENING_KINDS = ["narrow", "wide", "complex"] as const;
export type OpeningKind = (typeof OPENING_KINDS)[number];

export type Opening = {
  readonly site: number;
  readonly degree: number;
  readonly kind: OpeningKind;
};

/** Degree -> opening kind. Degree 0 is not an opening at all (filtered
 * out by `openings()` below, never returned here) -- this function is
 * only ever called for degree >= 1. */
function kindForDegree(d: number): OpeningKind {
  if (d <= 0) throw new Error("kindForDegree called with non-positive degree -- a degree-0 site is not an opening, see openings()");
  if (d === 1) return "narrow";
  if (d === 2) return "wide";
  return "complex"; // 3 or more
}

/**
 * Every site in the given chord graph where at least one chord
 * touches the perimeter, each classified by how many chords touch it.
 * Sites with degree 0 (no chord reaches them) are omitted entirely --
 * they are solid perimeter, not a zero-size opening.
 */
export function openings(graph: Graph): Opening[] {
  const out: Opening[] = [];
  for (let site = 0; site < SITES; site++) {
    const d = degree(graph, site);
    if (d > 0) out.push({ site, degree: d, kind: kindForDegree(d) });
  }
  return out;
}
