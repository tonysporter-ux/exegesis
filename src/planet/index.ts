/**
 * Planet Deep-Dive — a dedicated, single-planet simulation.
 * Requested directly: clicking a paused planet in a lab should hand
 * its real chemistry off to a page that does nothing else, so all
 * computation goes into continuing that one field's own Gray-Scott
 * dynamics indefinitely, watching whatever structure ("systems")
 * emerges, persists, splits, or disappears within it over time —
 * rather than the brief, fixed-length re-simulation mergeOriginFields
 * already runs at the moment of a physical merge.
 *
 * This is not a new simulation engine: it drives the same real,
 * exported production stepping rule (stepAWithInterference + step,
 * both already used by every other IAS field in this project) just
 * continuously, on a field handed in from outside rather than freshly
 * generated. The "systems" shown are individuateChannels's own real
 * glob detection — the same pipeline every world in this project is
 * judged by — run periodically on the live, still-evolving field, not
 * a second, bespoke definition of "system".
 *
 * Handoff mechanism: the originating lab writes the planet's
 * resolution/channels/params/mass to localStorage under a fresh key
 * and opens this page with that key in the URL
 * (?experiment=planet&id=<key>). Same-origin browser tabs share
 * localStorage, so no server or backend is needed — see planetHandoff
 * below, the one function both the sender and this module use, so the
 * payload shape can't quietly drift between the two sides.
 */
import { step, type GrayScottState, type GrayScottParams } from "@ias/reaction-diffusion";
import { stepAWithInterference, individuateChannels, COUPLING_STRENGTH, PERSISTENCE_CHECK_STEPS } from "@ias/index";
import { stepAtmosphere, type AtmosphereState } from "@atmosphere/index";
import type { FieldChannelName, IndividuatedGlob, OriginField } from "@core/types";
import { createRng, type Seed, type RngStream } from "@core/rng";
import { evolveOneRung, rungAtLeast, type BiologyState, type BiologicalRung } from "@biology/index";
import { findLecaCandidateNiches } from "@biology/leca";
import { groupIntoOrganisms } from "@biology/sexual-reproduction";
import { stepMetabolism, EMPTY_POPULATION, type Population } from "@biology/metabolism";
import { stepLineage, EMPTY_LINEAGE_STATE, type LineageState } from "@biology/lineage";
import { stepSpeciation, EMPTY_SPECIATION_STATE, type SpeciationState } from "@biology/speciation";

export const HANDOFF_STORAGE_PREFIX = "exegesis:planet-handoff:";

/** Plain-array mirror of AtmosphereState (Float64Array does not survive
 * JSON.stringify as written) -- carries everything stepAtmosphere needs
 * to keep going exactly where the source lab left off: its own real
 * tick count, so the Deep-Dive's reforcing schedule lines up with
 * whatever the lab had already reached, not a schedule restarting from
 * zero. */
export interface AtmosphereHandoff {
  readonly resolution: number;
  readonly u: number[];
  readonly v: number[];
  readonly params: GrayScottParams;
  readonly seed: Seed;
  readonly tick: number;
}

/** A real, already-derived habitability verdict for the source body, at
 * the moment of handoff -- computed from its own real composition and
 * temperatureK (gravity/materials.ts's surfaceMaterial/materialPhase),
 * not re-derived in this module, which otherwise knows nothing about
 * materials, density, or temperature (same separation of concerns
 * `sourceLabel` already keeps: a plain, already-computed fact handed
 * across the boundary, not a new cross-module dependency). This is the
 * real connection between the accretion lab's planetary physics and
 * the biology ladder below: whether a world is even ELIGIBLE to begin
 * climbing it (see DeepDiveSimulation.biology) depends on this, not on
 * anything about its chemistry's own internal structure. */
export interface HabitabilityVerdict {
  /** Whether the source body's real surface is, right now, genuinely
   * liquid water -- not frozen, not boiled away, and not some other
   * material entirely. The one real precondition this project enforces
   * for abiogenesis, matching the actual scientific consensus that
   * liquid water (not just "the right chemistry") is the baseline
   * requirement -- a stated, deliberately narrow choice, not a claim
   * that every real abiogenesis theory requires exactly this. */
  readonly hasLiquidWaterSurface: boolean;
  /** Human-facing real explanation of the verdict above, e.g. "surface
   * is liquid water at 310K" or "surface is silicate rock (molten
   * (lava)) -- no water present at the surface". */
  readonly note: string;
}

export interface PlanetHandoffPayload {
  readonly resolution: number;
  readonly channels: Record<FieldChannelName, number[]>;
  readonly paramsA: GrayScottParams;
  readonly paramsB: GrayScottParams;
  readonly mass: number;
  readonly sourceLabel: string;
  /** A deterministic seed carried over from the source simulation (a
   * child of its own root seed, per this project's own rng.ts
   * convention of deriving a child seed per subsystem/node rather than
   * sharing one instance) -- so this Deep-Dive's own biology rng
   * (below) is reproducible from the same real source, not wall-clock
   * randomness. */
  readonly rootSeed: Seed;
  readonly habitability: HabitabilityVerdict;
  /** Present only for a gas giant handed off with its own already-
   * running atmosphere (see gravity/accretion.ts's isGasGiant) --
   * absent for every rocky body, which has none to carry. */
  readonly atmosphere?: AtmosphereHandoff;
}

/** Writes a planet's real chemistry (and, if it has one, its real
 * already-running atmosphere) to localStorage and returns the id to
 * put in the new tab's URL. Channels/fields are serialized as plain
 * number arrays (not Float64Array, which does not survive
 * JSON.stringify as written) -- readPlanetHandoff converts back. */
export function writePlanetHandoff(payload: {
  readonly resolution: number;
  readonly channels: Record<FieldChannelName, Float64Array>;
  readonly paramsA: GrayScottParams;
  readonly paramsB: GrayScottParams;
  readonly mass: number;
  readonly sourceLabel: string;
  readonly rootSeed: Seed;
  readonly habitability: HabitabilityVerdict;
  readonly atmosphere?: AtmosphereState;
}): string {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  const serializable: PlanetHandoffPayload = {
    resolution: payload.resolution,
    channels: {
      density: Array.from(payload.channels.density),
      energy: Array.from(payload.channels.energy),
      cohesion: Array.from(payload.channels.cohesion),
      volatility: Array.from(payload.channels.volatility),
    },
    paramsA: payload.paramsA,
    paramsB: payload.paramsB,
    mass: payload.mass,
    sourceLabel: payload.sourceLabel,
    rootSeed: payload.rootSeed,
    habitability: payload.habitability,
    ...(payload.atmosphere
      ? {
          atmosphere: {
            resolution: payload.atmosphere.resolution,
            u: Array.from(payload.atmosphere.field.u),
            v: Array.from(payload.atmosphere.field.v),
            params: payload.atmosphere.params,
            seed: payload.atmosphere.seed,
            tick: payload.atmosphere.tick,
          },
        }
      : {}),
  };
  window.localStorage.setItem(HANDOFF_STORAGE_PREFIX + id, JSON.stringify(serializable));
  return id;
}

export function readPlanetHandoff(id: string): PlanetHandoffPayload | null {
  const raw = window.localStorage.getItem(HANDOFF_STORAGE_PREFIX + id);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PlanetHandoffPayload;
  } catch {
    return null;
  }
}

export interface DeepDiveOptions {
  mutualCoupling: boolean;
  interferenceKind: "feed" | "kill" | "diffusion" | "pulsedFeed";
}

export interface SystemSnapshot {
  readonly atTick: number;
  readonly globs: readonly IndividuatedGlob[];
}

export interface DeepDiveSimulation {
  systemA: GrayScottState;
  systemB: GrayScottState;
  tick: number;
  readonly resolution: number;
  paramsA: GrayScottParams;
  paramsB: GrayScottParams;
  /** The most recent confirmed systems snapshot (persistence-checked:
   * detected PERSISTENCE_CHECK_STEPS ago, confirmed against the field
   * as it stands now) -- never the raw, just-detected, not-yet-checked
   * candidate, so "systems" shown always means "real enough to have
   * survived being watched", the same standard every other glob in
   * this project is held to. */
  lastSystems: SystemSnapshot | null;
  /** A snapshot of channels taken PERSISTENCE_CHECK_STEPS ticks ago,
   * waiting to be compared against the current channels once that many
   * ticks have passed. */
  pendingSnapshot: { readonly atTick: number; readonly channels: Record<FieldChannelName, Float64Array> } | null;
  /** Present only when the handoff payload carried one (a gas giant
   * handed off from the accretion lab). Continues advancing every tick
   * alongside the interior chemistry -- see stepDeepDiveSimulation. */
  atmosphere: AtmosphereState | null;
  /** The real habitability verdict carried over from the source body
   * (see HabitabilityVerdict) -- the physical gate on whether `biology`
   * below is even allowed to leave "substrate", regardless of what this
   * field's own real chemistry structure does. */
  readonly habitability: HabitabilityVerdict;
  /** Where this world's real biology ladder currently stands (see
   * @biology/index). Starts at "substrate" and only ever advances (see
   * stepDeepDiveSimulation) -- never regresses even if habitability
   * were to change, since nothing in this project currently models
   * life dying back out once it exists; that's a real, stated
   * limitation, not an oversight. */
  biology: BiologyState;
  /** A deterministic rng derived from the handoff's own rootSeed (see
   * PlanetHandoffPayload), used only to derive child streams per
   * biology-evolution attempt -- never consumed directly, so this
   * reference itself never needs to change. */
  readonly rng: RngStream;
  /** Tracked organism population (see @biology/metabolism) -- starts
   * empty and is only ever updated once `biology.rung` is "leca" or
   * later (see HAS_REAL_CELLS below), the first rung where
   * findLecaCandidateNiches's output is the right real concept of "a
   * cell" to track energy/age for; a substrate or LUCA-only world has
   * no real cells yet to track. */
  population: Population;
  /** Pending, not-yet-realized reproduction seeds (see @biology/lineage)
   * -- starts empty and is only ever updated once `biology.rung` is
   * "sexual-reproduction" or later, the same real gate stepLineage
   * itself applies (see this file's own call site below). */
  lineage: LineageState;
  /** Candidate and confirmed real divergence between related, currently-
   * living organisms (see @biology/speciation) -- starts empty and is
   * only ever updated alongside `lineage`, the same real gate and the
   * same reasoning: there is no real ancestry to compare divergence
   * within before sexual-reproduction. */
  speciation: SpeciationState;
}

/** Whether this rung is far enough up the ladder for
 * findLecaCandidateNiches's output to mean "real cells" worth tracking
 * metabolism/population for -- substrate and LUCA are both pre-cellular
 * in this project's own ladder (see @biology/index's module comment),
 * so metabolism has nothing real to attach to yet at either of those. */
function hasRealCells(rung: BiologicalRung): boolean {
  return rung !== "substrate" && rung !== "luca";
}

export function createDeepDiveSimulation(payload: PlanetHandoffPayload): DeepDiveSimulation {
  const toFloat64 = (arr: readonly number[]): Float64Array => Float64Array.from(arr);
  const systemA: GrayScottState = {
    resolution: payload.resolution,
    u: toFloat64(payload.channels.density),
    v: toFloat64(payload.channels.energy),
  };
  const systemB: GrayScottState = {
    resolution: payload.resolution,
    u: toFloat64(payload.channels.cohesion),
    v: toFloat64(payload.channels.volatility),
  };
  const atmosphere: AtmosphereState | null = payload.atmosphere
    ? {
        resolution: payload.atmosphere.resolution,
        field: { resolution: payload.atmosphere.resolution, u: toFloat64(payload.atmosphere.u), v: toFloat64(payload.atmosphere.v) },
        params: payload.atmosphere.params,
        seed: payload.atmosphere.seed,
        tick: payload.atmosphere.tick,
      }
    : null;
  return {
    systemA,
    systemB,
    tick: 0,
    resolution: payload.resolution,
    paramsA: payload.paramsA,
    paramsB: payload.paramsB,
    lastSystems: null,
    pendingSnapshot: null,
    atmosphere,
    habitability: payload.habitability,
    biology: { rung: "substrate" },
    rng: createRng(payload.rootSeed),
    population: EMPTY_POPULATION,
    lineage: EMPTY_LINEAGE_STATE,
    speciation: EMPTY_SPECIATION_STATE,
  };
}

/** Builds the real OriginField this moment's confirmed systems snapshot
 * represents -- the same real shape (world/resolution/channels/globs)
 * every biology rung function in @biology/index is judged against,
 * built from this simulation's own actual live channels and its own
 * actual, persistence-confirmed glob detection, not a synthetic or
 * hand-authored stand-in. */
function currentOriginField(sim: DeepDiveSimulation, globs: readonly IndividuatedGlob[]): OriginField {
  return {
    world: { rootSeed: sim.rng.seed },
    resolution: sim.resolution,
    channels: currentChannels(sim),
    globs,
  };
}

/** Whether this field's own real chemistry structure, right now, would
 * satisfy the NEXT rung's criteria -- independent of the habitability
 * gate, so callers (the UI, in particular) can honestly distinguish
 * "this world's real chemistry would already qualify, but its real
 * physical conditions block it" from "neither the chemistry nor the
 * physical conditions are there yet." Reuses evolveOneRung itself (a
 * pure function of its inputs) as the single source of truth for what
 * "qualifies" means, rather than re-deriving per-rung logic here. */
export function nextRungWouldQualify(sim: DeepDiveSimulation): boolean {
  if (!sim.lastSystems) return false;
  const originField = currentOriginField(sim, sim.lastSystems.globs);
  const next = evolveOneRung(sim.biology, { originField, rng: sim.rng.child("preview") });
  return next.rung !== sim.biology.rung;
}

export function currentChannels(sim: DeepDiveSimulation): Record<FieldChannelName, Float64Array> {
  return { density: sim.systemA.u, energy: sim.systemA.v, cohesion: sim.systemB.u, volatility: sim.systemB.v };
}

function cloneChannels(channels: Record<FieldChannelName, Float64Array>): Record<FieldChannelName, Float64Array> {
  return {
    density: Float64Array.from(channels.density),
    energy: Float64Array.from(channels.energy),
    cohesion: Float64Array.from(channels.cohesion),
    volatility: Float64Array.from(channels.volatility),
  };
}

/** Advances one real tick with the exact production stepping rule, then
 * manages the rolling persistence-check window: every PERSISTENCE_CHECK_STEPS
 * ticks, snapshots the current channels as a new pending candidate, and
 * whenever a prior pending snapshot has aged exactly that many ticks,
 * resolves it into a confirmed `lastSystems` via the real
 * individuateChannels pipeline (candidate-time channels vs. now). */
export function stepDeepDiveSimulation(sim: DeepDiveSimulation, options: DeepDiveOptions): void {
  stepAWithInterference(sim.systemA, sim.paramsA, sim.systemB, options.mutualCoupling, options.interferenceKind, sim.tick);
  step(sim.systemB, sim.paramsB, { feedModulation: sim.systemA.v, couplingStrength: COUPLING_STRENGTH });
  sim.tick += 1;
  if (sim.atmosphere) stepAtmosphere(sim.atmosphere);

  if (sim.pendingSnapshot && sim.tick - sim.pendingSnapshot.atTick >= PERSISTENCE_CHECK_STEPS) {
    const result = individuateChannels(sim.pendingSnapshot.channels, currentChannels(sim), sim.resolution);
    sim.lastSystems = { atTick: sim.pendingSnapshot.atTick, globs: result.globs };
    sim.pendingSnapshot = null;
    // The real physics-to-biology gate: this world's chemistry is only
    // even allowed to attempt its next real rung if its actual surface
    // is, right now, genuine liquid water (see HabitabilityVerdict) --
    // a lava world or a frozen world stays at "substrate" forever, no
    // matter how perfectly its own field structure would otherwise
    // qualify (see nextRungWouldQualify, which checks that same
    // structure without this gate, for the UI to show the difference).
    if (sim.habitability.hasLiquidWaterSurface) {
      const originField = currentOriginField(sim, result.globs);
      sim.biology = evolveOneRung(sim.biology, { originField, rng: sim.rng.child(`biology-${sim.tick}`) });
    }
    // Metabolism/population tracking: only once this world has real
    // cells to track (see hasRealCells) -- a world stuck at substrate
    // or LUCA has nothing for stepMetabolism to attach energy/age to.
    // Reuses this exact resolved snapshot's own globs/channels, the
    // same real structure biology's own rung check just used, not a
    // second, separately-computed field.
    if (hasRealCells(sim.biology.rung)) {
      const lecaCandidates = findLecaCandidateNiches({ world: { rootSeed: sim.rng.seed }, resolution: sim.resolution, channels: currentChannels(sim), globs: result.globs });
      const organisms = groupIntoOrganisms({ resolution: sim.resolution, globs: result.globs }, lecaCandidates);
      sim.population = stepMetabolism(
        sim.population,
        organisms,
        { resolution: sim.resolution, globs: result.globs, channels: currentChannels(sim) },
        lecaCandidates,
        sim.tick,
        PERSISTENCE_CHECK_STEPS,
      );
      // Live reproduction/lineage tracking: only once this world's
      // biology has reached sexual-reproduction or later (see
      // @biology/lineage's own header comment on this gate). Reuses
      // this exact step's own just-updated population and the same
      // real globs/channels/lecaCandidates metabolism just used -- not
      // a second, separately-computed field.
      if (rungAtLeast(sim.biology.rung, "sexual-reproduction")) {
        const result2 = stepLineage(
          sim.population,
          sim.lineage,
          { resolution: sim.resolution, globs: result.globs, channels: currentChannels(sim) },
          lecaCandidates,
          sim.tick,
          sim.rng,
        );
        sim.population = result2.population;
        sim.lineage = result2.lineage;
        // Speciation: reuses this exact step's own just-updated
        // population and the same real lecaCandidates lineage just
        // used -- see @biology/speciation's own header comment for why
        // this can only mean anything once real ancestry (parentIds)
        // exists to compare divergence within.
        sim.speciation = stepSpeciation(sim.population, lecaCandidates, sim.speciation, sim.tick);
      }
    }
  }
  if (!sim.pendingSnapshot && sim.tick % PERSISTENCE_CHECK_STEPS === 0) {
    sim.pendingSnapshot = { atTick: sim.tick, channels: cloneChannels(currentChannels(sim)) };
  }
}
