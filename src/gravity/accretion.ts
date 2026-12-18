/**
 * Accretion — a third, real mode for the Gravitational Well lab,
 * requested directly: a stationary star, many small bodies that
 * actually accrete into a handful of bigger, visibly irregular
 * planets (not the existing "contact" mode's elastic bounce), and
 * each resulting planet carries its own real, merged Gray-Scott
 * chemistry -- a more promising source of varied planet chemistry
 * than a fixed handful of hand-placed planets, since accretion
 * combines many small starting chemistries in whatever order gravity
 * happens to bring them together.
 *
 * Deliberately a SEPARATE file from gravity/index.ts, not a change to
 * it: index.ts's existing "gravity" and "contact" modes are tested
 * (gravity/index.test.ts) for specific, real properties (orbital
 * stability, contact-force energy bookkeeping) that this mode does
 * not share and must not risk regressing. The two accordingly use
 * separate body/simulation types -- an AccretionBody is a superset of
 * index.ts's Body (same position/velocity/radius fields) but also
 * carries chemistry and an accretion-history shape, which index.ts's
 * Body intentionally does not.
 *
 * Deliberately NOT reusing cosmos/chemical-bodies.ts's
 * stepChemicalSystem/mergeChemicalBodies either: those construct a
 * fresh plain object on every merge containing only
 * id/mass/x/y/vx/vy/chemistry, so passing an AccretionBody through
 * them would silently drop its radius and shape history. `stepOrbits`
 * itself (pure gravity integration) is reused directly, since that
 * part has no such conflict.
 *
 * Real design choices, stated plainly:
 * - **Stationary star**: the star's position and velocity are pinned
 *   to (0, 0) after every step, overriding whatever real gravity would
 *   otherwise do to it (a real two-body system has the star recoil,
 *   even if only slightly, under momentum conservation). This is a
 *   deliberate simplification the user explicitly asked for
 *   ("stationary star"), not a bug or an accident of the star's mass
 *   dominating -- stated here so it isn't mistaken for either.
 * - **Merged radius**: `newRadius = cbrt(r1^3 + r2^3)` -- constant-
 *   density volume conservation, the same stated convention
 *   chemical-bodies.ts already uses for its own mass-based radius,
 *   applied here directly to the radius each body already carries
 *   (index.ts's own bodies already have a radius field; this mode
 *   doesn't invent a new mass-to-radius formula where a real one
 *   already exists in the data).
 * - **Shape as real accretion history, not decoration**: each body
 *   carries `shape`, the list of every original small body's offset
 *   from the combined body's current center of mass. On every merge,
 *   both parents' shape points are recentered (not just concatenated)
 *   so the union is still geometrically consistent. Rendered as a
 *   cluster of small circles rather than one big circle, so a body's
 *   on-screen irregularity is a direct, real readout of its actual
 *   accretion history -- how many bodies merged into it and in what
 *   relative arrangement -- not an invented or randomized silhouette.
 * - **Chemistry resolution/step counts**: 12x12, benchmarked directly
 *   (not assumed) at ~1.4s to generate real chemistry for 150 starting
 *   bodies, and ~1.3s total for a worst-case chain of 149 sequential
 *   real re-simulated merges at 100 steps each -- both comfortably
 *   interactive, spread across (not instantaneous at) however many
 *   ticks real collisions actually take to happen.
 */
import { createRng, type Seed, type RngStream } from "@core/rng";
import { stepOrbits, type CelestialBody } from "@cosmos/index";
import { generateOriginField, deriveWorldParams, mergeOriginFields, type MergeableField } from "@ias/index";
import { createAtmosphere, stepAtmosphere, type AtmosphereState } from "@atmosphere/index";
import {
  pickStartingMaterial,
  pureComposition,
  combineCompositions,
  temperatureAfterImpact,
  volumeForMass,
  radiusFromVolume,
  materialDef,
  AMBIENT_TEMPERATURE_K,
  type MaterialFraction,
  type MaterialDef,
} from "./materials";

export const ACCRETION_RESOLUTION = 12;
export const ACCRETION_GENERATION_STEPS = 250;
export const DEFAULT_ACCRETION_MERGE_STEPS = 150;
export const MIN_ACCRETION_PARTICLES = 10;
export const MAX_ACCRETION_PARTICLES = 150;
export const ACCRETION_SOFTENING = 0.08;
export const ACCRETION_TIME_STEP = 0.01;

const STAR_MASS = 10;
const STAR_RADIUS = 0.2;
const STAR_GM = 10; // G * STAR_MASS with G=1, matching index.ts's own circular-orbit formula convention

/** Every particle's mass is `TOTAL_PARTICLE_MASS / particleCount` (see
 * createAccretionSimulation below), so the combined mass of every
 * non-star particle always sums to this constant regardless of how
 * many particles the simulation started with. */
export const TOTAL_PARTICLE_MASS = 0.1;
/** A body qualifies as a gas giant once it has accreted at least this
 * many starting particles' worth of mass -- a real, stated, round
 * multiple (not tuned/fit to any particular outcome) meaning "has
 * genuinely absorbed several other bodies," not merely survived one
 * collision. Deliberately expressed relative to a single starting
 * particle's mass (which itself depends on particleCount), not as a
 * fixed fraction of TOTAL_PARTICLE_MASS directly: a fixed-fraction
 * threshold would be degenerate at low particle counts -- at
 * MIN_ACCRETION_PARTICLES=10, for instance, a single starting particle
 * already carries 10% of the total pool, so a "10% of total mass"
 * threshold would call every single unmerged starting particle a gas
 * giant immediately, which isn't a meaningful classification. Scaling
 * by particleCount keeps "gas giant" meaning the same real thing
 * (several real mergers) whatever particle count the user picks. */
export const GAS_GIANT_PARTICLE_MULTIPLE = 5;

export function singleParticleMass(particleCount: number): number {
  return TOTAL_PARTICLE_MASS / particleCount;
}

export function gasGiantMassThreshold(particleCount: number): number {
  return GAS_GIANT_PARTICLE_MULTIPLE * singleParticleMass(particleCount);
}

/** The star (id 0) is deliberately excluded -- it is not a planet, and
 * modeling a star's own atmosphere/corona is out of this feature's
 * scope. Mass only grows via merges in this simulation (no fission),
 * so a body that ever crosses the threshold stays a gas giant from
 * then on; no hysteresis is needed. */
export function isGasGiant(body: Pick<AccretionBody, "id" | "mass">, particleCount: number): boolean {
  return body.id !== 0 && body.mass >= gasGiantMassThreshold(particleCount);
}

export interface ShapePoint {
  readonly dx: number;
  readonly dy: number;
  readonly radius: number;
}

export interface AccretionBody {
  readonly id: number;
  readonly mass: number;
  readonly radius: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly chemistry: MergeableField;
  readonly shape: readonly ShapePoint[];
  /** Real, named material composition (see materials.ts) -- what this
   * body is actually made of, by mass. A starting particle/star is
   * 100% one material; a merged body is the real mass-weighted
   * combination of both parents' compositions (see
   * combineCompositions), not reset to a single new material. */
  readonly composition: readonly MaterialFraction[];
  /** A real, derived temperature-like quantity (see materials.ts's own
   * doc comment on temperatureAfterImpact for the physics and the
   * stated unit-scale choice). Starts at AMBIENT_TEMPERATURE_K and
   * rises from real impact heating on merge -- compared against the
   * dominant material's real melting point to derive solid/molten
   * state (materials.ts's isMolten/materialLabel). */
  readonly temperatureK: number;
  /** Present only once this body has qualified as a gas giant (see
   * isGasGiant) AND stepAccretionSimulation has had a tick to create
   * one for it -- absent otherwise, including for every rocky body
   * that never crosses the threshold. A merge deliberately does not
   * carry a parent's atmosphere forward (see mergeAccretionBodies'
   * own comment); it is recreated fresh, if the combined body still
   * qualifies, on the next tick. */
  readonly atmosphere?: AtmosphereState;
}

export interface AccretionMergeLogEntry {
  readonly tick: number;
  readonly absorbedId: number;
  readonly survivorId: number;
  readonly absorbedMass: number;
  readonly survivorMassBefore: number;
  readonly combinedMass: number;
  readonly combinedParticleCount: number;
}

export interface AccretionSimulation {
  bodies: readonly AccretionBody[];
  tick: number;
  readonly mergeLog: AccretionMergeLogEntry[];
  readonly seed: Seed;
  readonly particleCount: number;
}

/** `presetOverride` forces this body's own Gray-Scott params toward its
 * assigned real material's chosen preset pair (materials.ts), instead
 * of a free random pick -- the real replacement for "every body's
 * chemistry preset was picked uniformly at random, independent of
 * anything else." Reuses the existing, already-tested presetOverride
 * plumbing generateOriginField/deriveWorldParams already expose (the
 * atmosphere module already does exactly this to force "spots" --
 * same mechanism, different source of the override). */
function generateBodyChemistry(
  seed: Seed,
  material: MaterialDef,
): Pick<MergeableField, "channels" | "paramsA" | "paramsB"> {
  const presetOverride = { a: material.presetA, b: material.presetB };
  const field = generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution: ACCRETION_RESOLUTION,
    steps: ACCRETION_GENERATION_STEPS,
    presetOverride,
  });
  const { paramsA, paramsB } = deriveWorldParams(createRng(seed), presetOverride);
  return { channels: field.channels, paramsA, paramsB };
}

export function createAccretionSimulation(seed: Seed, particleCount: number): AccretionSimulation {
  if (!Number.isInteger(particleCount) || particleCount < MIN_ACCRETION_PARTICLES || particleCount > MAX_ACCRETION_PARTICLES) {
    throw new RangeError(`particleCount must be an integer from ${MIN_ACCRETION_PARTICLES} to ${MAX_ACCRETION_PARTICLES}`);
  }
  const rng = createRng(seed).child("accretion");
  const starRng = rng.child("star");
  // The star is real hydrogen/helium (like a real star) at a real
  // reference photosphere temperature (5778K, the Sun's own measured
  // value) -- but deliberately keeps its PRE-EXISTING fixed STAR_RADIUS
  // rather than this feature's new density-derived radius: the star's
  // mass/radius relationship was already a separate, stated, invented
  // convention (see this file's own top comment), and gas at real
  // stellar densities/pressures bears no resemblance to the simple
  // fixed low-pressure reference density materials.ts uses for a gas
  // giant's envelope -- deriving a "real" stellar radius from that
  // same formula would not actually be more real, just differently
  // arbitrary, so the existing fixed value is kept and stated as such.
  const starMaterial = materialDef("hydrogen-helium gas");
  const starChemistry = generateBodyChemistry(starRng.seed, starMaterial);
  const STAR_TEMPERATURE_K = 5778; // real reference: the Sun's own measured photosphere temperature
  const star: AccretionBody = {
    id: 0, mass: STAR_MASS, radius: STAR_RADIUS, x: 0, y: 0, vx: 0, vy: 0,
    chemistry: { channels: starChemistry.channels, paramsA: starChemistry.paramsA, paramsB: starChemistry.paramsB, mass: STAR_MASS },
    shape: [{ dx: 0, dy: 0, radius: STAR_RADIUS }],
    composition: pureComposition(starMaterial.name),
    temperatureK: STAR_TEMPERATURE_K,
  };

  const bodies: AccretionBody[] = [star];
  for (let i = 0; i < particleCount; i++) {
    const particleRng: RngStream = rng.child(`particle-${i}`);
    const angle = 2 * Math.PI * particleRng.next();
    const distance = Math.sqrt(4 + 21 * particleRng.next());
    const speed = Math.sqrt(STAR_GM * distance * distance / Math.pow(distance * distance + ACCRETION_SOFTENING ** 2, 1.5));
    const mass = 0.1 / particleCount; // same per-particle mass convention as gravity/index.ts's own createSimulation
    // Real material identity, astrophysically-grounded by orbital
    // distance (see materials.ts's own frost-line doc comment) --
    // replaces the previous fixed PARTICLE_RADIUS with a real,
    // material-density-derived one, so an iron-nickel particle is
    // visibly smaller than a water-ice particle of the same mass.
    const material = materialDef(pickStartingMaterial(particleRng.child("material"), distance));
    const radius = radiusFromVolume(volumeForMass(mass, material.density));
    const chemistrySeed = particleRng.child("chemistry").seed;
    const chemistry = generateBodyChemistry(chemistrySeed, material);
    bodies.push({
      id: i + 1,
      mass,
      radius,
      x: distance * Math.cos(angle),
      y: distance * Math.sin(angle),
      vx: -speed * Math.sin(angle),
      vy: speed * Math.cos(angle),
      chemistry: { channels: chemistry.channels, paramsA: chemistry.paramsA, paramsB: chemistry.paramsB, mass },
      shape: [{ dx: 0, dy: 0, radius }],
      composition: pureComposition(material.name),
      temperatureK: AMBIENT_TEMPERATURE_K,
    });
  }
  return { bodies, tick: 0, mergeLog: [], seed, particleCount };
}

function mergeAccretionBodies(
  a: AccretionBody,
  b: AccretionBody,
  chemistryMergeSteps: number,
): AccretionBody {
  const totalMass = a.mass + b.mass;
  const wa = a.mass / totalMass;
  const wb = b.mass / totalMass;
  const x = a.x * wa + b.x * wb;
  const y = a.y * wa + b.y * wb;
  const vx = a.vx * wa + b.vx * wb;
  const vy = a.vy * wa + b.vy * wb;
  // Volume-additive, real-density-consistent: each parent's own radius
  // already correctly encodes its own real, material-density-derived
  // volume (see createAccretionSimulation and the recursive nature of
  // this same formula), so summing r^3 still conserves real volume
  // exactly even though the two parents are now, in general, different
  // real materials of different densities -- no change needed to this
  // formula itself, just to what it's fed.
  const radius = Math.cbrt(a.radius ** 3 + b.radius ** 3);
  const composition = combineCompositions(a.composition, a.mass, b.composition, b.mass);
  const temperatureK = temperatureAfterImpact(a.mass, a.temperatureK, a.vx, a.vy, b.mass, b.temperatureK, b.vx, b.vy);
  const mergedChemistry = mergeOriginFieldsLocal(a, b, totalMass, chemistryMergeSteps);
  const shape: ShapePoint[] = [
    ...a.shape.map((p) => ({ dx: a.x + p.dx - x, dy: a.y + p.dy - y, radius: p.radius })),
    ...b.shape.map((p) => ({ dx: b.x + p.dx - x, dy: b.y + p.dy - y, radius: p.radius })),
  ];
  // Deliberately drops any atmosphere either parent already had, rather
  // than attempting to merge two independent Gray-Scott fields (which
  // would need its own real combination step, the way chemistry has
  // mergeOriginFields -- not built for atmospheres, so not faked here).
  // stepAccretionSimulation's own atmosphere pass runs immediately after
  // every tick's merges resolve, so a combined body that now qualifies
  // as a gas giant gets a fresh atmosphere the same tick it merged, not
  // one tick later.
  return {
    id: a.mass >= b.mass ? a.id : b.id,
    mass: totalMass,
    radius,
    x,
    y,
    vx,
    vy,
    chemistry: mergedChemistry,
    shape,
    composition,
    temperatureK,
  };
}

function mergeOriginFieldsLocal(a: AccretionBody, b: AccretionBody, totalMass: number, chemistryMergeSteps: number): MergeableField {
  const merged = mergeOriginFields({
    resolution: ACCRETION_RESOLUTION,
    a: a.chemistry,
    b: b.chemistry,
    steps: chemistryMergeSteps,
  });
  return { channels: merged.channels, paramsA: merged.mergedParams.paramsA, paramsB: merged.mergedParams.paramsB, mass: totalMass };
}

export interface StepAccretionSimulationOptions {
  readonly chemistryMergeSteps: number;
}

/** Advances one real tick: pure softened Newtonian gravity via the
 * same stepOrbits cosmos/index.ts already provides (reattaching
 * radius/chemistry/shape by id afterward, since stepOrbits returns
 * plain CelestialBody), then pins the star back to (0, 0) with zero
 * velocity -- the stated, deliberate "stationary star" override --
 * then repeatedly merges any pair found within contact distance
 * (radius sum) until none remain, logging each real merge. */
export function stepAccretionSimulation(simulation: AccretionSimulation, options: StepAccretionSimulationOptions): void {
  const byId = new Map(simulation.bodies.map((b) => [b.id, b]));
  const celestial: CelestialBody[] = simulation.bodies.map((b) => ({ id: b.id, mass: b.mass, x: b.x, y: b.y, vx: b.vx, vy: b.vy }));
  const stepped = stepOrbits(celestial, { g: 1, dt: ACCRETION_TIME_STEP, softening: ACCRETION_SOFTENING });

  let current: AccretionBody[] = stepped.map((s) => {
    const original = byId.get(s.id)!;
    const isStar = s.id === 0;
    return {
      ...original,
      x: isStar ? 0 : s.x,
      y: isStar ? 0 : s.y,
      vx: isStar ? 0 : s.vx,
      vy: isStar ? 0 : s.vy,
    };
  });
  simulation.tick += 1;

  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < current.length; i++) {
      for (let j = i + 1; j < current.length; j++) {
        const bodyI = current[i]!;
        const bodyJ = current[j]!;
        const distance = Math.hypot(bodyI.x - bodyJ.x, bodyI.y - bodyJ.y);
        if (distance < bodyI.radius + bodyJ.radius) {
          const combined = mergeAccretionBodies(bodyI, bodyJ, options.chemistryMergeSteps);
          const finalCombined = combined.id === 0 ? { ...combined, x: 0, y: 0, vx: 0, vy: 0 } : combined;
          const absorbed = bodyI.id === finalCombined.id ? bodyJ : bodyI;
          const survivorBefore = bodyI.id === finalCombined.id ? bodyI : bodyJ;
          simulation.mergeLog.push({
            tick: simulation.tick,
            absorbedId: absorbed.id,
            survivorId: finalCombined.id,
            absorbedMass: absorbed.mass,
            survivorMassBefore: survivorBefore.mass,
            combinedMass: finalCombined.mass,
            combinedParticleCount: finalCombined.shape.length,
          });
          current = [...current.slice(0, i), finalCombined, ...current.slice(i + 1, j), ...current.slice(j + 1)];
          merged = true;
          break outer;
        }
      }
    }
  }
  // Gas-giant atmospheres: create one for any body that has just
  // crossed the threshold (including one that just formed via a merge
  // above, which deliberately starts without one), and advance every
  // already-existing atmosphere by one real tick. Cheap even for many
  // simultaneous gas giants -- see atmosphere/index.ts's own benchmark
  // (tens of ms for 300 generation steps, ~1ms/step to continue).
  simulation.bodies = current.map((body) => {
    if (body.atmosphere) {
      stepAtmosphere(body.atmosphere);
      return body;
    }
    if (isGasGiant(body, simulation.particleCount)) {
      const atmosphereSeed = createRng(simulation.seed).child(`atmosphere-${body.id}-${simulation.tick}`).seed;
      return { ...body, atmosphere: createAtmosphere(atmosphereSeed) };
    }
    return body;
  });
}
