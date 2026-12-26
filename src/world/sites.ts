/**
 * Site graph — the first location/settlement substrate this project has
 * built. Every belief/tradition module up to and including npcLoop.ts's
 * first commit (see that module's header) has treated "neighbor" as "every
 * other Npc in the whole population," stated plainly there as an invented
 * placeholder standing in for a real spatial substrate. This module
 * replaces that placeholder with the smallest real thing that is still
 * honestly a *location* concept: a small set of named sites connected by an
 * adjacency graph, with each Npc resident at exactly one site.
 *
 * What this deliberately is NOT: this is not terrain, hydrology, or
 * geography. A sibling, much more mature codebase this project investigated
 * tonight (Exegesis-one/living-exegesis-chronicle, not part of this repo,
 * architecturally incompatible — different package manager, framework, and
 * major tool versions) has real drainage-network/priority-flood terrain
 * (its connected-geography.ts) feeding a real per-site hydrology+food-web
 * ecology (its native-ecology.ts). None of that geometry is reimplemented
 * here. What IS reimplemented, as a concept worth having now rather than
 * waiting for real terrain, is the STRUCTURAL idea that codebase's own
 * `teachAccess`/`shareSkill` split makes real: learning from people at your
 * own site is common and unrestricted; learning from a DIFFERENT site only
 * happens through an occasional visit, at a much lower rate, and only
 * between sites the graph calls adjacent. That split — not any specific
 * terrain shape — is the thing this module exists to make real.
 *
 * Topology: a plain ring (site i adjacent to i-1 and i+1, wrapping around).
 * This is a stated, invented convention, not a claim about real geography —
 * chosen because it is the simplest graph that is neither fully connected
 * (which would collapse back to "everyone is a neighbor") nor disconnected
 * (which would make cross-site transmission impossible to even test), and
 * because it gives a clean, unambiguous notion of "distance between sites"
 * (shortest hop count around the ring) to verify against: adjacent sites
 * (distance 1) should end up more alike than distant ones (distance 2+),
 * if the visit-bottleneck mechanism built on top of this graph is doing
 * anything real at all.
 */

export interface Site {
  readonly id: string;
  /** Other site ids directly reachable from this one by a single visit. */
  readonly neighbors: readonly string[];
}

export interface SiteGraph {
  readonly sites: readonly Site[];
}

/** Builds a ring of `count` sites named `site-0`, `site-1`, ... each
 * adjacent to its two ring-neighbors. `count` must be at least 3 (a ring of
 * 1 or 2 degenerates into self-loops or a single doubled edge, neither of
 * which is a meaningful "adjacent vs. distant" test case). */
export function buildRingSiteGraph(count: number): SiteGraph {
  if (count < 3) {
    throw new Error(`buildRingSiteGraph: count must be at least 3, got ${count}`);
  }
  const ids = Array.from({ length: count }, (_, i) => `site-${i}`);
  const sites: Site[] = ids.map((id, i) => ({
    id,
    neighbors: [ids[(i - 1 + count) % count]!, ids[(i + 1) % count]!],
  }));
  return { sites };
}

export function siteNeighbors(graph: SiteGraph, siteId: string): readonly string[] {
  return graph.sites.find((s) => s.id === siteId)?.neighbors ?? [];
}

/** Shortest hop count between two sites on `graph` (BFS) -- used only by
 * this module's own tests and verification, to state distance claims
 * precisely rather than eyeballing the ring. Returns -1 if unreachable
 * (cannot happen on a connected ring, but this does not assume the
 * graph passed in is always a ring). */
export function siteDistance(graph: SiteGraph, from: string, to: string): number {
  if (from === to) return 0;
  const seen = new Set<string>([from]);
  let frontier = [from];
  let dist = 0;
  while (frontier.length > 0) {
    dist += 1;
    const next: string[] = [];
    for (const id of frontier) {
      for (const n of siteNeighbors(graph, id)) {
        if (n === to) return dist;
        if (!seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return -1;
}

/** Assigns `npcIds` to `graph`'s sites round-robin, in the order given.
 * Deterministic (no rng needed) and deliberately simple: this project has
 * no migration mechanic yet, so residency is fixed for a population's
 * whole lifetime once assigned -- stated plainly as a current limitation,
 * not a design claim that people never move between sites. */
export function assignRoundRobin(npcIds: readonly string[], graph: SiteGraph): Readonly<Record<string, string>> {
  if (graph.sites.length === 0) {
    throw new Error("assignRoundRobin: graph has no sites");
  }
  const residency: Record<string, string> = {};
  npcIds.forEach((id, i) => {
    residency[id] = graph.sites[i % graph.sites.length]!.id;
  });
  return residency;
}
