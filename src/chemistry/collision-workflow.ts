import { stepChemicalSystemToContact, type ContactPair } from "@cosmos/chemical-bodies";
import type { OrbitStepOptions } from "@cosmos/index";
import type { ChemistryBody, ChemistrySimulation, MergeLogEntry, StepChemistrySimulationOptions } from "./index";

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface CollisionBodySnapshot {
  readonly id: number;
  readonly mass: number;
  readonly position: readonly [number, number];
  readonly velocity: readonly [number, number];
  readonly presetA: string;
  readonly presetB: string;
  readonly chemistry: {
    readonly channels: Readonly<Record<string, readonly number[]>>;
    readonly paramsA: JsonValue;
    readonly paramsB: JsonValue;
    readonly mass: number;
  };
  readonly notModeled: {
    readonly dimensionality: "2D only";
    readonly speciesAndPhases: null;
    readonly density: null;
    readonly temperatureAndThermodynamics: null;
    readonly shapeAttitudeSpinAndInertia: null;
    readonly environment: null;
  };
}

export interface CollisionCheckpoint {
  readonly version: 1;
  readonly eventId: string;
  readonly tick: number;
  readonly stepFraction: number;
  readonly estimatedContactFraction: number;
  readonly contacts: readonly ContactPair[];
  readonly bodies: readonly CollisionBodySnapshot[];
  readonly handbackLedger: {
    readonly massBefore: number;
    readonly massAfter: number;
    readonly momentumBefore: readonly [number, number];
    readonly momentumAfter: readonly [number, number];
    readonly energy: "not modeled by orbital chemistry experiment";
  };
  readonly systemState: {
    readonly tick: number;
    readonly seed: number;
    readonly planetCount: number;
    readonly bodies: readonly CollisionBodySnapshot[];
    readonly mergeLog: readonly MergeLogEntry[];
  };
  readonly chemistryStatus: "unresolved chemistry/no supported reaction";
}

export interface CollisionInspection {
  readonly eventId: string;
  readonly status: "inspected; no supported impact model";
  readonly unchangedInventory: true;
  readonly checkpoint: CollisionCheckpoint;
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function snapshotBody(body: ChemistryBody): CollisionBodySnapshot {
  return {
    id: body.id,
    mass: body.mass,
    position: [body.x, body.y],
    velocity: [body.vx, body.vy],
    presetA: body.presetA,
    presetB: body.presetB,
    chemistry: {
      channels: Object.fromEntries(Object.entries(body.chemistry.channels).map(([name, values]) => [name, Array.from(values)])),
      paramsA: JSON.parse(JSON.stringify(body.chemistry.paramsA)) as JsonValue,
      paramsB: JSON.parse(JSON.stringify(body.chemistry.paramsB)) as JsonValue,
      mass: body.chemistry.mass,
    },
    notModeled: {
      dimensionality: "2D only",
      speciesAndPhases: null,
      density: null,
      temperatureAndThermodynamics: null,
      shapeAttitudeSpinAndInertia: null,
      environment: null,
    },
  };
}

function snapshotBodies(simulation: ChemistrySimulation): readonly CollisionBodySnapshot[] {
  return [snapshotBody(simulation.star), ...simulation.bodies.map(snapshotBody)]
    .sort((a, b) => a.id - b.id);
}

function stateSnapshot(simulation: ChemistrySimulation) {
  return {
    tick: simulation.tick,
    seed: simulation.seed,
    planetCount: simulation.planetCount,
    bodies: snapshotBodies(simulation),
    mergeLog: JSON.parse(JSON.stringify(simulation.mergeLog)) as MergeLogEntry[],
  };
}

function sameState(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function applyBodySnapshot(snapshot: CollisionBodySnapshot): ChemistryBody {
  return {
    id: snapshot.id,
    mass: snapshot.mass,
    x: snapshot.position[0],
    y: snapshot.position[1],
    vx: snapshot.velocity[0],
    vy: snapshot.velocity[1],
    presetA: snapshot.presetA as ChemistryBody["presetA"],
    presetB: snapshot.presetB as ChemistryBody["presetB"],
    chemistry: {
      channels: Object.fromEntries(Object.entries(snapshot.chemistry.channels).map(([name, values]) => [name, Float64Array.from(values)])) as ChemistryBody["chemistry"]["channels"],
      paramsA: JSON.parse(JSON.stringify(snapshot.chemistry.paramsA)) as ChemistryBody["chemistry"]["paramsA"],
      paramsB: JSON.parse(JSON.stringify(snapshot.chemistry.paramsB)) as ChemistryBody["chemistry"]["paramsB"],
      mass: snapshot.chemistry.mass,
    },
  };
}

export function advanceChemistryToContact(
  simulation: ChemistrySimulation,
  options: Pick<StepChemistrySimulationOptions, "g" | "dt" | "radiusScale" | "chemistryMergeSteps">,
  ignoredPairs: ReadonlySet<string> = new Set(),
): CollisionCheckpoint | null {
  const allBodies = [simulation.star, ...simulation.bodies];
  const orbitOptions: OrbitStepOptions = {
    ...(options.g !== undefined ? { g: options.g } : {}),
    ...(options.dt !== undefined ? { dt: options.dt } : {}),
  };
  const result = stepChemicalSystemToContact(allBodies, orbitOptions, options.radiusScale, ignoredPairs);
  const byId = new Map(allBodies.map((body) => [body.id, body]));
  const contactBodies = result.bodies.map((body) => ({
    ...body,
    presetA: byId.get(body.id)!.presetA,
    presetB: byId.get(body.id)!.presetB,
  }));
  simulation.tick += result.fraction;
  const star = contactBodies.find((body) => body.id === simulation.star.id)!;
  simulation.star = star;
  simulation.bodies = contactBodies.filter((body) => body.id !== star.id);
  if (result.contacts.length === 0) return null;

  const bodies = snapshotBodies(simulation);
  const eventId = `collision-v1-${simulation.tick.toPrecision(14)}-${result.contacts.map((pair) => `${pair.aId}-${pair.bId}`).join("_")}`;
  const state = stateSnapshot(simulation);
  const mass = bodies.reduce((sum, body) => sum + body.mass, 0);
  const momentum: [number, number] = bodies.reduce<[number, number]>(
    (sum, body) => [sum[0] + body.mass * body.velocity[0], sum[1] + body.mass * body.velocity[1]],
    [0, 0],
  );
  return freezeDeep({
    version: 1,
    eventId,
    tick: simulation.tick,
    stepFraction: result.fraction,
    estimatedContactFraction: result.contactFraction,
    contacts: result.contacts,
    bodies,
    handbackLedger: {
      massBefore: mass,
      massAfter: mass,
      momentumBefore: momentum,
      momentumAfter: [...momentum] as [number, number],
      energy: "not modeled by orbital chemistry experiment",
    },
    systemState: state,
    chemistryStatus: "unresolved chemistry/no supported reaction",
  });
}

export function inspectCollision(checkpoint: CollisionCheckpoint): CollisionInspection {
  return freezeDeep({
    eventId: checkpoint.eventId,
    status: "inspected; no supported impact model",
    unchangedInventory: true,
    checkpoint,
  });
}

export function loadCollisionCheckpoint(serialized: string): CollisionCheckpoint | null {
  try {
    const value: unknown = JSON.parse(serialized);
    if (value === null || typeof value !== "object") return null;
    const checkpoint = value as CollisionCheckpoint;
    if (checkpoint.version !== 1 || typeof checkpoint.eventId !== "string" ||
        !Number.isFinite(checkpoint.tick) || !Array.isArray(checkpoint.contacts) ||
        !Array.isArray(checkpoint.bodies) || checkpoint.systemState?.bodies?.length !== checkpoint.bodies.length ||
        !Array.isArray(checkpoint.systemState.mergeLog) ||
        !checkpoint.handbackLedger ||
        checkpoint.chemistryStatus !== "unresolved chemistry/no supported reaction") return null;
    return freezeDeep(checkpoint);
  } catch {
    return null;
  }
}

export function restoreCollisionCheckpoint(
  simulation: ChemistrySimulation,
  checkpoint: CollisionCheckpoint,
): boolean {
  const state = checkpoint.systemState;
  if (checkpoint.version !== 1 || state.seed !== simulation.seed ||
      state.planetCount !== simulation.planetCount ||
      state.bodies.length === 0 ||
      !state.bodies.some((body) => body.id === 0)) return false;
  const restored = state.bodies.map(applyBodySnapshot);
  simulation.star = restored.find((body) => body.id === 0)!;
  simulation.bodies = restored.filter((body) => body.id !== 0);
  simulation.tick = state.tick;
  simulation.mergeLog.splice(0, simulation.mergeLog.length, ...state.mergeLog);
  return true;
}

export function commitCollisionOutcome(
  simulation: ChemistrySimulation,
  inspection: CollisionInspection,
  committedEventIds: Set<string>,
): readonly string[] {
  const checkpoint = inspection.checkpoint;
  if (inspection.eventId !== checkpoint.eventId || checkpoint.version !== 1) {
    throw new Error("Collision checkpoint identity or version is invalid.");
  }
  if (inspection.status !== "inspected; no supported impact model" || !inspection.unchangedInventory) {
    throw new Error("Collision must be inspected before an unchanged handback can be committed.");
  }
  if (committedEventIds.has(checkpoint.eventId)) throw new Error("Collision checkpoint was already committed.");
  if (!sameState(stateSnapshot(simulation), checkpoint.systemState)) {
    throw new Error("Orbital state changed after the collision checkpoint; refusing a partial commit.");
  }

  const restored = checkpoint.systemState.bodies.map(applyBodySnapshot);
  simulation.star = restored.find((body) => body.id === 0)!;
  simulation.bodies = restored.filter((body) => body.id !== 0);
  simulation.tick = checkpoint.systemState.tick;
  simulation.mergeLog.splice(0, simulation.mergeLog.length, ...checkpoint.systemState.mergeLog);
  committedEventIds.add(checkpoint.eventId);
  return checkpoint.contacts.map(({ aId, bId }) => `${Math.min(aId, bId)}:${Math.max(aId, bId)}`);
}
