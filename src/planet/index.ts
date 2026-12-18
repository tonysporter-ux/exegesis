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
import type { FieldChannelName, IndividuatedGlob } from "@core/types";
import type { Seed } from "@core/rng";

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

export interface PlanetHandoffPayload {
  readonly resolution: number;
  readonly channels: Record<FieldChannelName, number[]>;
  readonly paramsA: GrayScottParams;
  readonly paramsB: GrayScottParams;
  readonly mass: number;
  readonly sourceLabel: string;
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
  };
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
  }
  if (!sim.pendingSnapshot && sim.tick % PERSISTENCE_CHECK_STEPS === 0) {
    sim.pendingSnapshot = { atTick: sim.tick, channels: cloneChannels(currentChannels(sim)) };
  }
}
