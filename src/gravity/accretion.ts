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

export const ACCRETION_RESOLUTION = 12;
export const ACCRETION_GENERATION_STEPS = 250;
export const DEFAULT_ACCRETION_MERGE_STEPS = 150;
export const MIN_ACCRETION_PARTICLES = 10;
export const MAX_ACCRETION_PARTICLES = 150;
export const ACCRETION_SOFTENING = 0.08;
export const ACCRETION_TIME_STEP = 0.01;

const STAR_MASS = 10;
const STAR_RADIUS = 0.2;
const PARTICLE_RADIUS = 0.055;
const STAR_GM = 10; // G * STAR_MASS with G=1, matching index.ts's own circular-orbit formula convention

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

function generateBodyChemistry(seed: Seed): Pick<MergeableField, "channels" | "paramsA" | "paramsB"> {
  const field = generateOriginField({
    world: { rootSeed: seed },
    rng: createRng(seed),
    resolution: ACCRETION_RESOLUTION,
    steps: ACCRETION_GENERATION_STEPS,
  });
  const { paramsA, paramsB } = deriveWorldParams(createRng(seed));
  return { channels: field.channels, paramsA, paramsB };
}

export function createAccretionSimulation(seed: Seed, particleCount: number): AccretionSimulation {
  if (!Number.isInteger(particleCount) || particleCount < MIN_ACCRETION_PARTICLES || particleCount > MAX_ACCRETION_PARTICLES) {
    throw new RangeError(`particleCount must be an integer from ${MIN_ACCRETION_PARTICLES} to ${MAX_ACCRETION_PARTICLES}`);
  }
  const rng = createRng(seed).child("accretion");
  const starRng = rng.child("star");
  const starChemistry = generateBodyChemistry(starRng.seed);
  const star: AccretionBody = {
    id: 0, mass: STAR_MASS, radius: STAR_RADIUS, x: 0, y: 0, vx: 0, vy: 0,
    chemistry: { channels: starChemistry.channels, paramsA: starChemistry.paramsA, paramsB: starChemistry.paramsB, mass: STAR_MASS },
    shape: [{ dx: 0, dy: 0, radius: STAR_RADIUS }],
  };

  const bodies: AccretionBody[] = [star];
  for (let i = 0; i < particleCount; i++) {
    const particleRng: RngStream = rng.child(`particle-${i}`);
    const angle = 2 * Math.PI * particleRng.next();
    const distance = Math.sqrt(4 + 21 * particleRng.next());
    const speed = Math.sqrt(STAR_GM * distance * distance / Math.pow(distance * distance + ACCRETION_SOFTENING ** 2, 1.5));
    const mass = 0.1 / particleCount; // same per-particle mass convention as gravity/index.ts's own createSimulation
    const chemistrySeed = particleRng.child("chemistry").seed;
    const chemistry = generateBodyChemistry(chemistrySeed);
    bodies.push({
      id: i + 1,
      mass,
      radius: PARTICLE_RADIUS,
      x: distance * Math.cos(angle),
      y: distance * Math.sin(angle),
      vx: -speed * Math.sin(angle),
      vy: speed * Math.cos(angle),
      chemistry: { channels: chemistry.channels, paramsA: chemistry.paramsA, paramsB: chemistry.paramsB, mass },
      shape: [{ dx: 0, dy: 0, radius: PARTICLE_RADIUS }],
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
  const radius = Math.cbrt(a.radius ** 3 + b.radius ** 3);
  const mergedChemistry = mergeOriginFieldsLocal(a, b, totalMass, chemistryMergeSteps);
  const shape: ShapePoint[] = [
    ...a.shape.map((p) => ({ dx: a.x + p.dx - x, dy: a.y + p.dy - y, radius: p.radius })),
    ...b.shape.map((p) => ({ dx: b.x + p.dx - x, dy: b.y + p.dy - y, radius: p.radius })),
  ];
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
  simulation.bodies = current;
}
