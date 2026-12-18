/**
 * Planet Chemistry — the real browser-lab wiring for the user's own
 * stated design: "planets with different chemistries rotating around
 * a sun and colliding, merging at times... to provide dynamic
 * chemistry." This is not a new simulation written for the occasion;
 * it drives the actual, already-tested machinery
 * (cosmos/chemical-bodies.ts's stepChemicalSystem/mergeChemicalBodies,
 * and ias/index.ts's mergeOriginFields) interactively, instead of
 * leaving it exercised only by unit tests and throwaway scripts. See
 * docs/ARCHITECTURE.md's "Planet chemistry merging" entry for the
 * full build history, the two scope choices the user picked (true
 * merge; re-run Gray-Scott on the combined field), and the real
 * production-scale empirical check (merged chemistry individuated
 * MORE structure than either parent, not less, in the one case
 * tested).
 *
 * Deliberately NOT reusing gravity/index.ts's existing model: that
 * experiment is a star plus up to 150 near-identical-mass dust
 * particles (an accretion-disk picture). This is a different, smaller
 * picture -- a handful of individually distinct named planets -- so
 * it uses cosmos/index.ts's real N-body gravity directly, the same
 * module chemical-bodies.ts and the light-sensing work already build
 * on, rather than a third reimplementation of orbital mechanics.
 *
 * The star itself also carries a real (small) generated chemistry
 * field, rather than a placeholder -- so if a planet ever falls into
 * the star, stepChemicalSystem's merge rule applies to it exactly the
 * same honest way as a planet-planet merge, with no special-cased
 * fake data standing in for real simulation.
 *
 * Interactive-speed tradeoffs, stated plainly rather than hidden:
 * - Chemistry resolution is 24x24, far below the 140x140 used for the
 *   production-scale empirical check in ARCHITECTURE.md, because this
 *   runs live in a browser on every interaction, not as an offline
 *   script. Benchmarked directly before picking this number (not
 *   assumed): at 24x24, both initial field generation (600 steps) and
 *   a full re-simulated merge (hundreds of steps) complete in tens of
 *   milliseconds in Node -- expected to stay well under a perceptible
 *   UI freeze in-browser, though browser JS engines were not
 *   separately benchmarked.
 * - The chemistry-merge re-simulation step count is exposed as a user
 *   control, not hidden behind an invented default: mergeOriginFields
 *   itself has no principled default for this (stated in its own doc
 *   comment), so this surfaces it as a real open parameter to explore
 *   rather than quietly picking one number and presenting it as
 *   settled.
 * - The mass-to-radius convention for collision detection
 *   (bodyRadius's radiusScale) is the same invented, stated constant-
 *   density convention chemical-bodies.ts already documents -- not
 *   re-derived here.
 */
import { createRng, type Seed, type RngStream } from "@core/rng";
import { createCircularOrbit, type CelestialBody } from "@cosmos/index";
import {
  stepChemicalSystem,
  type ChemicalBody,
  type MergeEvent as ChemicalMergeEvent,
} from "@cosmos/chemical-bodies";
import {
  generateOriginField,
  deriveWorldParams,
  PATTERN_PRESET_NAMES,
  type PatternPresetName,
} from "@ias/index";

export const CHEMISTRY_RESOLUTION = 24;
export const CHEMISTRY_GENERATION_STEPS = 600;
export const DEFAULT_CHEMISTRY_MERGE_STEPS = 400;
export const MIN_PLANETS = 2;
export const MAX_PLANETS = 8;

/** Dimensionless, chosen (not physically calibrated -- same stated
 * convention as cosmos/index.ts's own `g`/`dt` defaults) so that a
 * handful of planets at these distances/masses produce orbital
 * periods on a readable tick scale and occasional, not constant,
 * close approaches. */
const STAR_MASS = 50000;
const MIN_PLANET_MASS = 20;
const MAX_PLANET_MASS = 200;
const ORBIT_BASE_DISTANCE = 30;
const ORBIT_SPACING = 25;
const ORBIT_JITTER = 10;

export interface MergeLogEntry {
  readonly tick: number;
  readonly absorbedId: number;
  readonly survivorId: number;
  readonly absorbedMass: number;
  readonly survivorMassBefore: number;
  readonly combinedMass: number;
  readonly presets: { readonly absorbedPresetA: PatternPresetName; readonly absorbedPresetB: PatternPresetName };
}

export interface ChemistryBody extends ChemicalBody {
  readonly presetA: PatternPresetName;
  readonly presetB: PatternPresetName;
}

export interface ChemistrySimulation {
  star: ChemistryBody;
  bodies: readonly ChemistryBody[];
  tick: number;
  readonly mergeLog: MergeLogEntry[];
  readonly seed: Seed;
  readonly planetCount: number;
}

function generateChemistry(planetSeed: Seed, presetA: PatternPresetName, presetB: PatternPresetName) {
  const field = generateOriginField({
    world: { rootSeed: planetSeed },
    rng: createRng(planetSeed),
    resolution: CHEMISTRY_RESOLUTION,
    steps: CHEMISTRY_GENERATION_STEPS,
    presetOverride: { a: presetA, b: presetB },
  });
  const { paramsA, paramsB } = deriveWorldParams(createRng(planetSeed), { a: presetA, b: presetB });
  return { channels: field.channels, paramsA, paramsB, globCount: field.globs.length };
}

function buildBody(id: number, mass: number, orbit: Omit<CelestialBody, "id" | "mass">, rng: RngStream): ChemistryBody {
  const presetA = rng.pick(PATTERN_PRESET_NAMES);
  const presetB = rng.pick(PATTERN_PRESET_NAMES);
  const planetSeed = rng.seed;
  const chemistry = generateChemistry(planetSeed, presetA, presetB);
  return {
    id,
    mass,
    x: orbit.x,
    y: orbit.y,
    vx: orbit.vx,
    vy: orbit.vy,
    presetA,
    presetB,
    chemistry: { channels: chemistry.channels, paramsA: chemistry.paramsA, paramsB: chemistry.paramsB, mass },
  };
}

export function createChemistrySimulation(seed: Seed, planetCount: number): ChemistrySimulation {
  if (!Number.isInteger(planetCount) || planetCount < MIN_PLANETS || planetCount > MAX_PLANETS) {
    throw new RangeError(`planetCount must be an integer from ${MIN_PLANETS} to ${MAX_PLANETS}`);
  }
  const rng = createRng(seed).child("planet-chemistry");
  const starRng = rng.child("star");
  const star = buildBody(0, STAR_MASS, { x: 0, y: 0, vx: 0, vy: 0 }, starRng);
  const starBody: CelestialBody = { id: 0, mass: STAR_MASS, x: 0, y: 0, vx: 0, vy: 0 };

  const bodies: ChemistryBody[] = [];
  for (let i = 0; i < planetCount; i++) {
    const planetRng = rng.child(`planet-${i}`);
    const mass = MIN_PLANET_MASS + planetRng.next() * (MAX_PLANET_MASS - MIN_PLANET_MASS);
    const distance = ORBIT_BASE_DISTANCE + i * ORBIT_SPACING + planetRng.next() * ORBIT_JITTER;
    const angle = planetRng.next() * 2 * Math.PI;
    const orbit = createCircularOrbit({ id: i + 1, mass, central: starBody, distance, angleRadians: angle });
    bodies.push(buildBody(i + 1, mass, orbit, planetRng.child("chemistry")));
  }
  return { star, bodies, tick: 0, mergeLog: [], seed, planetCount };
}

export interface StepChemistrySimulationOptions {
  readonly chemistryMergeSteps: number;
  readonly g?: number;
  readonly dt?: number;
  readonly radiusScale?: number;
}

/** Advances the simulation one real orbital tick via the actual tested
 * stepChemicalSystem (star included in the mergeable set, so a planet
 * falling into the star is handled the same honest way as a
 * planet-planet merge). Every real merge is appended to
 * `simulation.mergeLog` from stepChemicalSystem's own onMerge
 * callback -- not reconstructed after the fact, which would be
 * genuinely ambiguous once more than one merge happens in a tick.
 * Mutates `simulation` in place (tick, bodies, star, mergeLog), the
 * same mutation style gravity/index.ts's own stepSimulation already
 * uses for this lab.
 *
 * Identifying the star after stepping: id 0 always keeps the star's
 * id, never a planet's, because mergeChemicalBodies keeps whichever
 * side has the greater mass, and the star's mass (50000) is always
 * far greater than any planet's (20-200) in this module's own
 * construction above -- stated as a real consequence of that mass
 * gap, not an assumption independent of it. */
export function stepChemistrySimulation(simulation: ChemistrySimulation, options: StepChemistrySimulationOptions): void {
  const presetsById = new Map<number, { presetA: PatternPresetName; presetB: PatternPresetName }>();
  presetsById.set(simulation.star.id, { presetA: simulation.star.presetA, presetB: simulation.star.presetB });
  for (const body of simulation.bodies) presetsById.set(body.id, { presetA: body.presetA, presetB: body.presetB });

  const allBodies: ChemicalBody[] = [simulation.star, ...simulation.bodies];
  const events: ChemicalMergeEvent[] = [];
  const after = stepChemicalSystem(
    allBodies,
    { ...(options.g !== undefined ? { g: options.g } : {}), ...(options.dt !== undefined ? { dt: options.dt } : {}) },
    { resolution: CHEMISTRY_RESOLUTION, chemistryMergeSteps: options.chemistryMergeSteps, ...(options.radiusScale !== undefined ? { radiusScale: options.radiusScale } : {}) },
    (event) => events.push(event),
  );
  simulation.tick += 1;

  for (const event of events) {
    const survivorId = event.combined.id;
    const absorbed = event.a.id === survivorId ? event.b : event.a;
    const survivorBefore = event.a.id === survivorId ? event.a : event.b;
    const absorbedPresets = presetsById.get(absorbed.id) ?? { presetA: "coral" as PatternPresetName, presetB: "coral" as PatternPresetName };
    simulation.mergeLog.push({
      tick: simulation.tick,
      absorbedId: absorbed.id,
      survivorId,
      absorbedMass: absorbed.mass,
      survivorMassBefore: survivorBefore.mass,
      combinedMass: event.combined.mass,
      presets: { absorbedPresetA: absorbedPresets.presetA, absorbedPresetB: absorbedPresets.presetB },
    });
  }

  const nextStar = after.find((b) => b.id === simulation.star.id)!;
  simulation.star = { ...nextStar, presetA: presetsById.get(nextStar.id)!.presetA, presetB: presetsById.get(nextStar.id)!.presetB };
  simulation.bodies = after
    .filter((b) => b.id !== nextStar.id)
    .map((b) => ({ ...b, presetA: presetsById.get(b.id)?.presetA ?? "coral", presetB: presetsById.get(b.id)?.presetB ?? "coral" }));
}
