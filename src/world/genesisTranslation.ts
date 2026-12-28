/**
 * Genesis -> live-world translation layer (Task #65 of the `drive-web-w1`
 * integration plan, option C -- see
 * `docs/design/drive-web-world-integration-plan.md` and this project's own
 * `docs/ARCHITECTURE.md` entry for the `src/npc/humanoid.ts` /
 * `src/world/construction.ts` / `src/world/genesis.ts` port). This is NEW
 * design work, not a port: nothing here comes from the `exegesis-unified`
 * source workspace. It is the actual point Tony chose option C for: run
 * `genesis.ts`'s epoch-gated world-history simulation ONCE, OFFLINE, before
 * a game's present moment begins, then translate its final state into this
 * project's REAL substrate -- `sites.ts`'s `SiteGraph` and the real `Npc`/
 * `Knot` types from `@core/types` -- rather than ever running the live grid
 * physics (`stepHumanoidWorld`, `stepGenesis`) during actual gameplay.
 *
 * Three pieces, in dependency order:
 *
 * 1. `runGenesisToFounding` -- runs the existing, already-verified
 *    `createBarrenGenesisWorld`/`stepGenesis` primitives from
 *    `src/world/genesis.ts` one tick at a time (not `advanceToEpoch`,
 *    which internally does the same thing but discards the information),
 *    externally observing when `gen.epoch` changes to build an
 *    `EpochHistoryEntry[]` -- how many world-ticks each pre-human epoch
 *    (E0_TECTONICS .. E3B_HOMINID) actually took THIS run, not the
 *    configured minimum step budget (`evaluateEpochGate` can hold an
 *    epoch open well past its configured minimum if the real ecological
 *    condition isn't met yet, so the configured minimums are not an
 *    honest substitute for what actually happened). This is read-only
 *    observation around the untouched, already-committed `genesis.ts` --
 *    no change to that file, no reimplementation of its stepping logic.
 *
 * 2. `translateGenesisToSiteGraph` -- builds a REAL `SiteGraph` from the
 *    genesis run's actual terrain, replacing `sites.ts`'s own documented
 *    placeholder (a "plain ring... a stated, invented convention, not a
 *    claim about real geography", per that module's header). One site per
 *    DISTINCT grid cell any founding NPC ever ends the run occupying
 *    (named by its real `(x, y)` grid coordinate, e.g. `cell-4-7`), with
 *    adjacency computed by actual land-only BFS hop-distance on the
 *    genesis substrate (so a river or lake between two cells that look
 *    close on a Euclidean map correctly keeps them non-adjacent) rather
 *    than straight-line distance. Two sites are "adjacent" when their hop
 *    distance is at most `adjacencyRadius` (default 2) -- this radius is,
 *    like `sites.ts`'s ring topology itself, a plainly stated INVENTED
 *    convention (chosen to roughly match how spread out `genesis.ts`'s
 *    own founding-terrace selection already is: `colonizeHumans` places
 *    the band across the founding cell plus its immediate dry neighbors,
 *    a radius-~1.4 cluster), not a claim that real settlements are
 *    "close" at exactly this hop count.
 *
 * 3. `translateFoundingNpcs` -- builds this project's REAL `Npc` records
 *    (`{ id, knot, braid, lens }` from `@core/types`, not the genesis
 *    layer's own unrelated `HumanoidNpc` physiology record -- see
 *    `src/npc/humanoid.ts`'s header on that distinction) for every
 *    founding-band member, living or dead. Each one's `knot` carries
 *    over, VERBATIM, the real gameplay events `src/npc/humanoid.ts`
 *    already recorded during the run itself (`hunt-success`,
 *    `windfall-shared`, `component-placed` -- see that file and
 *    `src/world/genesis.ts`/`src/world/construction.ts`) -- nothing
 *    invented there, since those events are already real recorded
 *    history. On top of that, TWO kinds of genuinely-derived historical
 *    events are prepended, built ONLY from data the run actually
 *    computed:
 *      - one `"epoch-history"` event per entry in `EpochHistoryEntry[]`
 *        (the real, observed per-epoch duration from step 1 above);
 *      - one `"founding-arrival"` event per NPC, timestamped at the real
 *        world-tick the band arrived (the E3B_HOMINID -> E4_HUMANITY
 *        transition), recording the real chosen `foundingCell` and real
 *        band size/bandmates `colonizeHumans` actually used.
 *    The `E3B_HOMINID` epoch-history event additionally carries a real
 *    `hominidOutcome` (spawned/survivor counts, extinction) in its
 *    `detail` -- see `EpochHistoryEntry`'s own doc comment. Numeric
 *    population data `genesis.ts` already computes, not a narrated event.
 *    Deliberately NOT attempted: narrated "drought" or "migration"
 *    events. `genesis.ts` does not model either as a discrete, named
 *    phenomenon it tracks anywhere (there is no drought detector, and no
 *    per-NPC movement-path history beyond a MOVE action COUNT in
 *    `actionCounts.MOVE` -- the actual sequence of cells visited is not
 *    retained). Inventing "a drought happened at tick N" or reconstructing
 *    a migration path from data the run never recorded would be exactly
 *    the kind of narrated-not-computed content this project's standing
 *    discipline forbids. If per-epoch climate summaries or real NPC
 *    movement trails are wanted later, that is new tracking to add to
 *    `genesis.ts`/`humanoid.ts` first (so there is something real to
 *    translate), not something to fabricate here.
 *
 * `translateGenesisRun`/`translateGenesisToWorldState` compose the above
 * into, respectively, the raw `{ npcs, siteGraph, siteOf }` triple and a
 * full, ready-to-step `WorldState` (`src/world/index.ts`) that
 * `src/world/npcLoop.ts`'s existing, already-verified `stepNpcForagingTick`
 * can run against immediately -- no changes needed to that module either.
 */

import type { Knot, KnotEvent, Npc, WorldId } from "@core/types";
import { isLandCell, type SubstrateState } from "@ecology/index";
import type { WorldState } from "./index";
import {
  createBarrenGenesisWorld,
  isHominidAnimal,
  stepGenesis,
  type GenesisConfig,
  type GenesisEpoch,
  type GenesisWorldState,
} from "./genesis";
import type { Site, SiteGraph } from "./sites";

/** How long one pre-human epoch actually took THIS run (not the configured
 * minimum -- `evaluateEpochGate` can hold an epoch open longer than its
 * configured step budget when the real condition isn't met yet), measured
 * two different, deliberately NOT interchangeable ways:
 *
 *  - `startedAtStep`/`endedAtStep`/`ticksSpent` count real
 *    `stepGenesis(gen, 1, true)` calls made since this run began -- always
 *    meaningful, for every epoch, as a measure of DURATION.
 *  - `endedAtWorldTick` is `world.substrate.tick` at the moment this epoch
 *    ended -- the SAME clock `src/npc/humanoid.ts`'s real gameplay `Knot`
 *    events use, for placing this transition correctly IN SEQUENCE
 *    alongside those events.
 *
 * These two are NOT the same clock and were initially, wrongly, conflated:
 * during `E0_TECTONICS`/`E1_HYDROLOGY`, `genesis.ts` only calls
 * `stepTectonics`/`stepHydrology`, neither of which advances
 * `substrate.tick` (only `stepPlantWorld`/`stepAnimalWorld`, first called
 * in `E1B_MICROBIAL`, do that) -- so `endedAtWorldTick` is genuinely,
 * correctly `0` for those two epochs (that really is what `substrate.tick`
 * read at that real moment), while `ticksSpent` (step-count-based) still
 * honestly reports the real, nonzero duration those two epochs took. Once
 * `E1B_MICROBIAL` begins, the step count and `substrate.tick` advance in
 * lockstep by exactly 1 per `stepGenesis` call from then on, but they do
 * NOT share the same zero point (the step count has already accumulated
 * every pre-`E1B` step, while `substrate.tick` only starts from that point)
 * -- so `endedAtStep` and `endedAtWorldTick` permanently differ by a fixed
 * offset (the total `E0`+`E1` step count) from `E1B_MICROBIAL` onward. Use
 * `ticksSpent` for "how long did this take"; use `endedAtWorldTick` for
 * "when did this happen, on the clock real gameplay events share."
 *
 * `hominidOutcome` is present ONLY on the `E3B_HOMINID` entry (`undefined`
 * on every other epoch) and is real, already-computed population data, not
 * a narrated event -- consistent with this file's own stated discipline
 * (see header: no invented "drought"/"migration" events). `spawnedCount`
 * is every real hominid (either of `genesis.ts`'s two niche species --
 * see `isHominidAnimal`) this run ever created (alive or dead, i.e.
 * `genesis.ts`'s own real spawn count from `colonizeHominids`);
 * `survivorCount` is how many were still alive at the EXACT E3B->E4
 * transition moment -- the same state `colonizeHumans` itself reads to
 * size and populate the founding band (see that function's own comments
 * in `genesis.ts`) -- not an earlier, pre-attrition snapshot. `extinct` is
 * just `survivorCount === 0`, kept as its own field so a consumer doesn't
 * have to re-derive it. */
export interface EpochHistoryEntry {
  readonly epoch: GenesisEpoch;
  readonly startedAtStep: number;
  readonly endedAtStep: number;
  readonly ticksSpent: number;
  readonly endedAtWorldTick: number;
  readonly hominidOutcome?: {
    readonly spawnedCount: number;
    readonly survivorCount: number;
    readonly extinct: boolean;
  };
}

/**
 * Runs a fresh `GenesisWorldState` from barren crust through to
 * `E4_HUMANITY`, then `postFoundingTicks` further ticks of real gameplay
 * (so founding NPCs' `Knot`s have real post-arrival history -- hunts,
 * shares, built components -- to translate, not just an empty arrival
 * moment), recording each pre-human epoch's REAL observed duration along
 * the way. Pure read-only observation around `stepGenesis`; does not
 * reimplement or alter any of its stepping/gating logic.
 */
export function runGenesisToFounding(
  config: Partial<GenesisConfig> = {},
  postFoundingTicks = 20,
): { readonly gen: GenesisWorldState; readonly epochHistory: readonly EpochHistoryEntry[] } {
  const gen = createBarrenGenesisWorld(config);
  const epochHistory: EpochHistoryEntry[] = [];

  let curEpoch = gen.epoch;
  let curEpochStartStep = 0;
  let stepCount = 0;

  while (gen.epoch !== "E4_HUMANITY") {
    stepGenesis(gen, 1, true);
    stepCount += 1;
    if (gen.epoch !== curEpoch) {
      // Read at this EXACT moment, before curEpoch is reassigned below:
      // gen.epoch has just become the new epoch (the stepGenesis call
      // above just fired colonizeHumans, if curEpoch was E3B_HOMINID),
      // so the animal population here is precisely the state that
      // function itself read to size and populate the founding band --
      // not an earlier, pre-attrition snapshot.
      const hominidOutcome =
        curEpoch === "E3B_HOMINID"
          ? (() => {
              const foragers = gen.world.animalWorld.animals.filter(isHominidAnimal);
              const survivorCount = foragers.filter((a) => a.alive).length;
              return { spawnedCount: foragers.length, survivorCount, extinct: survivorCount === 0 };
            })()
          : undefined;
      epochHistory.push({
        epoch: curEpoch,
        startedAtStep: curEpochStartStep,
        endedAtStep: stepCount,
        ticksSpent: stepCount - curEpochStartStep,
        endedAtWorldTick: gen.world.substrate.tick,
        ...(hominidOutcome ? { hominidOutcome } : {}),
      });
      curEpoch = gen.epoch;
      curEpochStartStep = stepCount;
    }
  }

  // `colonizeHumans` fires on E4_HUMANITY's own first tick (guarded by
  // `humansColonized`), so this also produces the founding arrival itself
  // plus `postFoundingTicks` of real subsequent gameplay history.
  stepGenesis(gen, postFoundingTicks, true);

  return { gen, epochHistory };
}

function cellCoords(cellIdx: number, width: number): { readonly x: number; readonly y: number } {
  return { x: cellIdx % width, y: Math.floor(cellIdx / width) };
}

function cellSiteId(cellIdx: number, width: number): string {
  const { x, y } = cellCoords(cellIdx, width);
  return `cell-${x}-${y}`;
}

/** Shortest land-only hop distance between two grid cells (4-neighbor,
 * bounded, never crossing water), capped at `maxRadius` for efficiency --
 * a distance beyond that radius is never going to count as "adjacent"
 * anyway, so the BFS need not explore further. Returns -1 if `to` is not
 * reached within `maxRadius` hops. */
function landHopDistance(sub: SubstrateState, from: number, to: number, maxRadius: number): number {
  if (from === to) return 0;
  const { width, height } = sub.config;
  const seen = new Set<number>([from]);
  let frontier = [from];
  let dist = 0;
  while (frontier.length > 0 && dist < maxRadius) {
    dist += 1;
    const next: number[] = [];
    for (const idx of frontier) {
      const { x, y } = cellCoords(idx, width);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nIdx = ny * width + nx;
        if (!isLandCell(sub, nIdx)) continue;
        if (nIdx === to) return dist;
        if (!seen.has(nIdx)) {
          seen.add(nIdx);
          next.push(nIdx);
        }
      }
    }
    frontier = next;
  }
  return -1;
}

export interface GenesisSiteTranslation {
  readonly siteGraph: SiteGraph;
  readonly siteOf: Readonly<Record<string, string>>;
}

const DEFAULT_ADJACENCY_RADIUS = 2;

/**
 * Builds a real `SiteGraph` from `gen`'s actual terrain (see this module's
 * header for the full rationale): one site per distinct cell a founding
 * NPC occupies at run's end, land-hop-adjacency within `adjacencyRadius`.
 * Deterministic: cells are sorted by index before site ids are assigned,
 * so two runs with identical genesis state produce an identical graph.
 */
export function translateGenesisToSiteGraph(
  gen: GenesisWorldState,
  adjacencyRadius = DEFAULT_ADJACENCY_RADIUS,
): GenesisSiteTranslation {
  const sub = gen.world.substrate;
  const { width } = sub.config;

  const cellSet = new Set<number>();
  for (const npc of gen.world.npcs) cellSet.add(npc.cellIdx);
  const cells = Array.from(cellSet).sort((a, b) => a - b);

  const ids = cells.map((ci) => cellSiteId(ci, width));
  const neighborsOf: Record<string, string[]> = {};
  for (const id of ids) neighborsOf[id] = [];

  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      const d = landHopDistance(sub, cells[i]!, cells[j]!, adjacencyRadius);
      if (d >= 1) {
        neighborsOf[ids[i]!]!.push(ids[j]!);
        neighborsOf[ids[j]!]!.push(ids[i]!);
      }
    }
  }

  const sites: Site[] = ids.map((id) => ({ id, neighbors: neighborsOf[id]! }));

  const siteOf: Record<string, string> = {};
  for (const npc of gen.world.npcs) siteOf[npc.id] = cellSiteId(npc.cellIdx, width);

  return { siteGraph: { sites }, siteOf };
}

function appendEvents(knot: Knot, events: readonly KnotEvent[]): Knot {
  return { npcId: knot.npcId, events: [...events, ...knot.events] };
}

/**
 * Builds this project's real `Npc` records for every founding-band member
 * (living or dead at run's end -- a dead founder is still real founding
 * history). See this module's header for exactly what is translated
 * verbatim (the NPC's own real `Knot` events from gameplay) versus what is
 * newly derived (epoch-history + founding-arrival events) versus what is
 * deliberately NOT fabricated (drought/migration narratives).
 */
export function translateFoundingNpcs(
  gen: GenesisWorldState,
  epochHistory: readonly EpochHistoryEntry[],
): Npc[] {
  const lastPreHumanEpoch = epochHistory[epochHistory.length - 1];
  const foundingArrivalTick = lastPreHumanEpoch?.endedAtWorldTick ?? gen.world.substrate.tick;
  const allIds = gen.world.npcs.map((h) => h.id);

  const sharedHistoryEvents: KnotEvent[] = epochHistory.map((e) => ({
    at: e.endedAtWorldTick,
    kind: "epoch-history",
    participants: [],
    detail: {
      epoch: e.epoch,
      ticksSpent: e.ticksSpent,
      ...(e.hominidOutcome ? { hominidOutcome: e.hominidOutcome } : {}),
    },
  }));

  return gen.world.npcs.map((h) => {
    const arrivalEvent: KnotEvent = {
      at: foundingArrivalTick,
      kind: "founding-arrival",
      participants: [h.id],
      detail: {
        cellIdx: gen.foundingCell,
        bandSize: allIds.length,
        bandmates: allIds.filter((id) => id !== h.id),
      },
    };
    const knot = appendEvents(appendEvents(h.knot, [arrivalEvent]), sharedHistoryEvents);
    return {
      id: h.id,
      knot,
      braid: { npcId: h.id },
      lens: { npcId: h.id },
    };
  });
}

export interface GenesisTranslation {
  readonly npcs: readonly Npc[];
  readonly siteGraph: SiteGraph;
  readonly siteOf: Readonly<Record<string, string>>;
}

/** Composes `translateGenesisToSiteGraph` + `translateFoundingNpcs`. */
export function translateGenesisRun(
  gen: GenesisWorldState,
  epochHistory: readonly EpochHistoryEntry[],
  adjacencyRadius = DEFAULT_ADJACENCY_RADIUS,
): GenesisTranslation {
  const { siteGraph, siteOf } = translateGenesisToSiteGraph(gen, adjacencyRadius);
  const npcs = translateFoundingNpcs(gen, epochHistory);
  return { npcs, siteGraph, siteOf };
}

/**
 * Assembles a complete, ready-to-step `WorldState` (`src/world/index.ts`)
 * from a finished genesis run -- the actual integration point: the result
 * can be passed straight into `src/world/npcLoop.ts`'s already-verified
 * `stepNpcForagingTick`/`runNpcForagingTicks` with no further wiring.
 */
export function translateGenesisToWorldState(
  gen: GenesisWorldState,
  epochHistory: readonly EpochHistoryEntry[],
  worldId: WorldId,
  adjacencyRadius = DEFAULT_ADJACENCY_RADIUS,
): WorldState {
  const { npcs, siteGraph, siteOf } = translateGenesisRun(gen, epochHistory, adjacencyRadius);
  return { id: worldId, tick: gen.world.substrate.tick, npcs, siteGraph, siteOf };
}
