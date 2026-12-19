/**
 * Tree-of-life layout: turns the real, already-recorded ancestry in
 * `Population.organisms` (metabolism.ts never evicts a dead
 * TrackedOrganism, so every id this world has ever tracked, and every
 * real `parentIds` link @biology/lineage ever recorded, is still
 * sitting right there) plus @biology/speciation's own confirmed
 * divergence events into a plain, renderable node/edge/marker
 * structure -- no DOM, no drawing, just real data laid out on two
 * axes so a view module can draw it however it likes.
 *
 * Stated plainly, what this module does NOT do: it does not invent or
 * propagate a "species" label onto any organism this project never
 * actually measured one for. A confirmed divergence
 * (ConfirmedSpeciationEvent) is a real, specific fact about ONE pair
 * of organisms at the moment they were confirmed to disagree in
 * measured `coreSystem` from a real shared ancestor -- it says nothing
 * about which system any of their own descendants, if any, ended up
 * with (this project has never measured that, and `coreSystem` is
 * re-measured fresh from live field chemistry every window, not a
 * trait this module could even look up for a long-dead ancestor). So
 * divergence markers below annotate the exact three real organisms a
 * confirmation names (the two that diverged, and their MRCA) --
 * nothing is shaded, colored, or labeled "species A" beyond those
 * three nodes.
 *
 * GRAPH SHAPE, stated plainly: this is a real two-parent ancestry
 * graph, not a strict tree -- `TrackedOrganism.parentIds` links two
 * distinct parent ids to each child; the same organism can be a
 * parent in more than one real reproduction event the live simulation
 * actually ran, and two full siblings share both parent edges rather
 * than branching from one shared trunk node the way a conventional
 * phylogenetic tree draws speciation. Nothing here collapses that
 * into an artificial strict-tree shape; `TreeEdge` is accordingly a
 * real DAG edge (possibly 2 inbound edges per child), not a 1-parent
 * tree edge.
 *
 * LAYOUT, stated plainly (a real, deterministic, but simple choice --
 * not claimed optimal): x position is `generation`, lineage.ts's own
 * real "1 + max(parent generations) at birth" value, read directly,
 * never recomputed or guessed here. y position is a per-generation
 * slot index, assigned by a single left-to-right pass over
 * generations in increasing order, placing each node's y as close as
 * possible to the mean y of its already-placed parents (a simple
 * barycenter heuristic, reducing but not eliminating edge crossings
 * at this project's real population scale -- dozens of organisms, not
 * thousands); a root organism (no parents yet placed) keeps the next
 * free slot in its own generation, in increasing id order, for a
 * deterministic, reproducible layout given the same population.
 */

import type { CauseOfDeath, Population, TrackedOrganism } from "./metabolism";
import type { ConfirmedSpeciationEvent, SpeciationState } from "./speciation";

export interface TreeNode {
  readonly id: number;
  /** Read directly from the real TrackedOrganism; see this module's
   * header comment -- never recomputed. */
  readonly generation: number;
  /** This node's assigned layout column -- equal to `generation`,
   * exposed directly so a view module never has to re-derive it. */
  readonly x: number;
  /** This node's assigned layout row within its generation; see the
   * header comment's barycenter heuristic. */
  readonly y: number;
  readonly alive: boolean;
  readonly causeOfDeath?: CauseOfDeath;
  readonly diedAtTick?: number;
  readonly parentIds?: readonly [number, number];
  /** Real, persisted values from @biology/lineage, carried straight
   * through -- undefined exactly when lineage.ts never assigned one
   * (see TrackedOrganism's own doc comment), never defaulted. */
  readonly compatibilityAllele?: number;
  readonly lightMetabolism?: number;
}

export interface TreeEdge {
  readonly parentId: number;
  readonly childId: number;
}

/** One real confirmed divergence, naming the exact three organisms
 * involved -- see header comment on why this never propagates onto
 * any other node. */
export interface DivergenceMarker {
  readonly mrcaId: number;
  readonly organismAId: number;
  readonly organismBId: number;
  readonly systemA: "A" | "B";
  readonly systemB: "A" | "B";
  readonly confirmedAtTick: number;
}

export interface TreeOfLife {
  readonly nodes: readonly TreeNode[];
  readonly edges: readonly TreeEdge[];
  readonly divergences: readonly DivergenceMarker[];
  /** Highest `generation` among all nodes, 0 if there are none -- a
   * real, already-known bound exposed so a view module can size an
   * x-axis without re-scanning `nodes` itself. */
  readonly maxGeneration: number;
  /** Largest per-generation slot count assigned (see header comment's
   * y-axis) -- same convenience for sizing a y-axis. */
  readonly maxSlot: number;
}

export const EMPTY_TREE_OF_LIFE: TreeOfLife = { nodes: [], edges: [], divergences: [], maxGeneration: 0, maxSlot: 0 };

/**
 * Builds a full tree-of-life layout from everything this world has
 * ever actually tracked -- every organism `population.organisms` has
 * ever held (alive or long dead, metabolism.ts never evicts), every
 * real parent link, and every event `speciation` has confirmed so
 * far. Pure and side-effect free; safe to call every draw tick (this
 * project's real population scale makes the O(n log n) sort and O(n)
 * passes below cheap).
 */
export function buildTreeOfLife(population: Population, speciation: SpeciationState): TreeOfLife {
  if (population.organisms.length === 0) return EMPTY_TREE_OF_LIFE;

  const byGeneration = new Map<number, TrackedOrganism[]>();
  for (const organism of population.organisms) {
    const bucket = byGeneration.get(organism.generation);
    if (bucket) bucket.push(organism);
    else byGeneration.set(organism.generation, [organism]);
  }
  const generations = [...byGeneration.keys()].sort((a, b) => a - b);
  for (const generation of generations) {
    byGeneration.get(generation)!.sort((a, b) => a.id - b.id);
  }

  const yById = new Map<number, number>();
  const nodes: TreeNode[] = [];
  const edges: TreeEdge[] = [];
  let maxSlot = 0;

  for (const generation of generations) {
    const members = byGeneration.get(generation)!;
    // Slots already taken in THIS generation, so two siblings (or any
    // two organisms whose barycenter heuristic lands on the same row)
    // never silently overlap -- the next free slot nearest the
    // preferred row wins instead.
    const takenSlots = new Set<number>();

    for (const organism of members) {
      let preferredY: number;
      if (organism.parentIds) {
        const parentYs = organism.parentIds.map((id) => yById.get(id)).filter((y): y is number => y !== undefined);
        preferredY = parentYs.length > 0 ? parentYs.reduce((sum, y) => sum + y, 0) / parentYs.length : takenSlots.size;
      } else {
        preferredY = takenSlots.size;
      }

      let y = Math.round(preferredY);
      // Nearest free slot to the preferred row, scanning outward --
      // deterministic (ties broken toward the lower slot number) and
      // guaranteed to terminate since this generation's member count
      // is finite.
      let offset = 0;
      while (takenSlots.has(y)) {
        offset++;
        const up = Math.round(preferredY) - offset;
        const down = Math.round(preferredY) + offset;
        if (!takenSlots.has(up) && up >= 0) { y = up; break; }
        if (!takenSlots.has(down)) { y = down; break; }
      }
      takenSlots.add(y);
      yById.set(organism.id, y);
      if (y > maxSlot) maxSlot = y;

      nodes.push({
        id: organism.id,
        generation: organism.generation,
        x: organism.generation,
        y,
        alive: organism.alive,
        ...(organism.causeOfDeath !== undefined ? { causeOfDeath: organism.causeOfDeath } : {}),
        ...(organism.diedAtTick !== undefined ? { diedAtTick: organism.diedAtTick } : {}),
        ...(organism.parentIds !== undefined ? { parentIds: organism.parentIds } : {}),
        ...(organism.compatibilityAllele !== undefined ? { compatibilityAllele: organism.compatibilityAllele } : {}),
        ...(organism.lightMetabolism !== undefined ? { lightMetabolism: organism.lightMetabolism } : {}),
      });

      if (organism.parentIds) {
        for (const parentId of organism.parentIds) {
          edges.push({ parentId, childId: organism.id });
        }
      }
    }
  }

  const divergences: DivergenceMarker[] = speciation.confirmed.map((event: ConfirmedSpeciationEvent) => ({
    mrcaId: event.mrcaId,
    organismAId: event.organismAId,
    organismBId: event.organismBId,
    systemA: event.systemA,
    systemB: event.systemB,
    confirmedAtTick: event.confirmedAtTick,
  }));

  return {
    nodes,
    edges,
    divergences,
    maxGeneration: generations[generations.length - 1] ?? 0,
    maxSlot,
  };
}
