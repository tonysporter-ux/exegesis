/**
 * Cosmos — a real, small N-body gravitational system (a star plus a
 * handful of planets) standing in for the thing light-sensitivity
 * needs that nothing in this codebase has had until now: an actual
 * physical source of light, with a real reason to vary over time and
 * space, rather than an arbitrary constant or a repurposed abstract
 * channel.
 *
 * Scope, chosen directly by the user after being asked to pick between
 * three real options (a light source layered onto the existing IAS
 * field, this -- a small real orbital mechanics layer, N-body with a
 * handful of bodies -- or a full astrophysical simulation of stellar
 * formation/accretion): THIS is the middle option. It is genuine
 * Newtonian gravity, not a scripted ellipse -- a second planet really
 * perturbs the first's orbit, confirmed directly below, not assumed --
 * but it is not stellar astrophysics: no formation, no nucleosynthesis,
 * no accretion disk, no realistic mass/distance scale. The star is
 * just the single dominant mass in an otherwise ordinary gravitational
 * N-body system, built with the exact same numerical-integration
 * discipline biology/physics.ts already established (semi-implicit
 * Euler, pure, deterministic, fixed ascending-id iteration order).
 *
 * Deliberately separate from biology/physics.ts even though both are
 * "N-body with pairwise forces": that module models short-range
 * contact/cohesion between globs on the SAME toroidal field the
 * biology layer already lives on; this module models long-range
 * gravity on its own, UNWRAPPED 2D plane (orbits don't wrap around a
 * torus) at a completely different spatial and time scale. Sharing
 * code between them would entangle two physically unrelated force
 * laws for no real benefit.
 *
 * What this module deliberately does NOT do: it does not read or write
 * the IAS field's channels. `insolationAt` computes a light intensity
 * value for a position on a field's own coordinate grid, but wiring
 * that into organisms' drives (a heritable lightSensitivity trait,
 * read inside biology/drives.ts) is a separate, later wiring stage --
 * the same staged discipline physics.ts's own module comment already
 * established for itself.
 */

export interface CelestialBody {
  readonly id: number;
  readonly mass: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
}

export interface OrbitStepOptions {
  /** Gravitational constant in this module's own invented unit system
   * -- NOT real-world G (6.674e-11 in SI units would make every orbit
   * below effectively motionless at any tractable tick scale). Chosen,
   * like contactStiffness in physics.ts, so a star/planet system with
   * "reasonable" masses and distances (hundreds of mass units, tens to
   * hundreds of distance units) produces orbital periods on a
   * tick-readable scale (tens to low thousands of ticks) -- a unit
   * choice, not a physical constant, and not yet calibrated against
   * anything. */
  readonly g?: number;
  readonly dt?: number;
  /** Softening length added (in quadrature) to every pairwise distance
   * before computing gravitational force -- standard N-body numerical
   * practice, not a physical effect: without it, two bodies passing
   * arbitrarily close produce an arbitrarily large force and the
   * integrator blows up. Keeps this module's "stepOrbits can't throw a
   * practically-unbounded force at a normal timestep" guarantee
   * honest, the same role the dist<1e-9 guard plays in physics.ts
   * (there, coincidence is treated as non-interacting; here, softening
   * caps the force instead, since real orbital bodies should still
   * attract each other at close range, just not infinitely). */
  readonly softening?: number;
}

const ORBIT_DEFAULTS = {
  g: 1,
  dt: 1,
  softening: 0.5,
} as const;

/**
 * Advances every body one fixed timestep under pairwise Newtonian
 * gravity (F = G*m1*m2/r^2, softened). Pure -- returns a new array,
 * never mutates its input -- and fully deterministic: iterates pairs
 * in a fixed (ascending id) order and uses no RNG, so the same input
 * always produces the same output. Unwrapped (no toroidal wrapping):
 * an orbital plane has no edges to wrap around, unlike the biology
 * layer's finite field.
 */
export function stepOrbits(bodies: readonly CelestialBody[], options: OrbitStepOptions = {}): readonly CelestialBody[] {
  const g = options.g ?? ORBIT_DEFAULTS.g;
  const dt = options.dt ?? ORBIT_DEFAULTS.dt;
  const softening = options.softening ?? ORBIT_DEFAULTS.softening;

  const sorted = [...bodies].sort((a, b) => a.id - b.id);
  const n = sorted.length;
  const fx = new Array<number>(n).fill(0);
  const fy = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = sorted[i]!;
      const b = sorted[j]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distSquared = dx * dx + dy * dy + softening * softening;
      const dist = Math.sqrt(distSquared);
      const forceMag = (g * a.mass * b.mass) / distSquared;
      const fxUnit = dx / dist;
      const fyUnit = dy / dist;
      fx[i]! += fxUnit * forceMag;
      fy[i]! += fyUnit * forceMag;
      fx[j]! -= fxUnit * forceMag;
      fy[j]! -= fyUnit * forceMag;
    }
  }

  return sorted.map((b, i) => {
    const vx = b.vx + (fx[i]! / b.mass) * dt;
    const vy = b.vy + (fy[i]! / b.mass) * dt;
    return { id: b.id, mass: b.mass, x: b.x + vx * dt, y: b.y + vy * dt, vx, vy };
  });
}

/** The orbital speed a body needs, at `distance` from a body of
 * `centralMass`, to hold a circular orbit under this module's own `g`
 * -- the standard v = sqrt(GM/r) result, used only to construct a
 * physically sensible STARTING condition (createCircularOrbit below),
 * never assumed to stay exactly circular once stepOrbits (real N-body,
 * not a scripted ellipse) takes over. */
export function circularOrbitVelocity(centralMass: number, distance: number, g: number = ORBIT_DEFAULTS.g): number {
  return Math.sqrt((g * centralMass) / distance);
}

/** Kepler's third law: the period of a circular orbit at `distance`
 * around a body of `centralMass`. Used to pick tick-scale parameters
 * (rotation/orbit ratios) deliberately, not to assume real orbits stay
 * exactly periodic once N-body perturbation is in play. */
export function orbitalPeriod(centralMass: number, distance: number, g: number = ORBIT_DEFAULTS.g): number {
  return 2 * Math.PI * Math.sqrt(distance ** 3 / (g * centralMass));
}

/** Places a body on a circular orbit around `central` at `distance`
 * and `angleRadians`, with the exact velocity circularOrbitVelocity
 * computes -- a deliberately chosen, physically consistent STARTING
 * state (not itself a guarantee the orbit stays circular; once a
 * second planet exists, stepOrbits's real N-body forces can and do
 * perturb it, confirmed directly in this module's own tests). Orbits
 * prograde (counter-clockwise) by convention; pass a negative
 * `direction` for retrograde. */
export function createCircularOrbit(options: {
  readonly id: number;
  readonly mass: number;
  readonly central: CelestialBody;
  readonly distance: number;
  readonly angleRadians: number;
  readonly g?: number;
  readonly direction?: 1 | -1;
}): CelestialBody {
  const g = options.g ?? ORBIT_DEFAULTS.g;
  const direction = options.direction ?? 1;
  const speed = circularOrbitVelocity(options.central.mass, options.distance, g);
  const x = options.central.x + options.distance * Math.cos(options.angleRadians);
  const y = options.central.y + options.distance * Math.sin(options.angleRadians);
  // Velocity tangent to the radius vector, rotated 90 degrees.
  const vx = options.central.vx + direction * -Math.sin(options.angleRadians) * speed;
  const vy = options.central.vy + direction * Math.cos(options.angleRadians) * speed;
  return { id: options.id, mass: options.mass, x, y, vx, vy };
}

export function distanceBetween(a: CelestialBody, b: CelestialBody): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export interface InsolationOptions {
  /** The biology field's own resolution -- the field's x-axis is
   * treated as the planet's rotational longitude, wrapping at this
   * value exactly the way the toroidal biology field already wraps,
   * so a light value computed here lines up with real glob positions
   * with no unit conversion. */
  readonly resolution: number;
  /** How many ticks the planet takes to complete one full rotation
   * (its own spin, a separate thing from how long it takes to orbit
   * the star). Free parameter -- chosen, not derived, the same way
   * physics.ts's own constants were: pick something much shorter than
   * the orbital period so "day" and "season" are visibly different
   * timescales, the same ratio Earth's own day/year has, scaled down
   * to tick-readable numbers. */
  readonly rotationPeriodTicks: number;
  readonly tick: number;
  readonly distanceToStar: number;
  /** The distance at which insolation intensity is defined as exactly
   * 1 (before the day/night falloff is applied) -- an inverse-square
   * normalization choice, not a physical constant; pick a planet's own
   * nominal/average orbital distance here so "1.0" means "this
   * planet's ordinary brightness," not an arbitrary absolute unit. */
  readonly referenceDistance: number;
  /** Ambient light level on the night side (never literally zero on a
   * real planet -- starlight, scattered light, whatever a world's own
   * narrative wants it to mean). Defaults to 0: a deliberately stark
   * day/night split, the simplest honest starting point, not a claim
   * that real planets have none. */
  readonly nightFloor?: number;
  /** Optional planetary axial tilt (obliquity) in radians. When omitted
   * or 0, `insolationAt` preserves the exact latitude-independent
   * day/night cosine falloff used by all existing biology tests. When
   * non-zero, `y` is mapped to latitude [-pi/2, +pi/2] and solar
   * declination `axialTiltRadians * sin(orbitalPhaseRadians)` produces
   * genuine seasonal irradiance and day-length shifts across latitudes.
   *
   * PROVENANCE: this field, `orbitalPhaseRadians` below, the branch in
   * `insolationAt` that uses them, and `canopyLight` were all ported
   * verbatim from the same source workspace as `@ecology/driveWeb.ts`
   * (see that file's header) -- `cosmos/index.ts` on
   * `exegesis-unified`'s `drive-web-w1` branch -- because
   * `@ecology/substrate.ts` (part of the `drive-web-w1` world-genesis
   * chain being ported for the "pre-game world-history generator"
   * integration plan, `docs/design/drive-web-world-integration-plan.md`)
   * calls `insolationAt` with real axial tilt and orbital phase to get
   * latitude-dependent seasons for its climate model. Backward
   * compatible by construction: both new fields are optional and the
   * `tilt === 0` branch below reproduces the prior behavior exactly. */
  readonly axialTiltRadians?: number;
  /** Orbital phase in radians (0 = vernal equinox, pi/2 = northern
   * summer solstice, pi = autumnal equinox, 3*pi/2 = northern winter).
   * Used only when `axialTiltRadians` is non-zero. Defaults to 0. */
  readonly orbitalPhaseRadians?: number;
}

/** The sub-solar longitude (the point on the field's x-axis directly
 * "facing" the star) at a given tick -- advances linearly with tick,
 * wrapping at `resolution` exactly like every other toroidal quantity
 * in this codebase. */
export function subSolarLongitude(tick: number, rotationPeriodTicks: number, resolution: number): number {
  const fraction = (tick / rotationPeriodTicks) % 1;
  const wrapped = ((fraction % 1) + 1) % 1; // handles any negative tick defensively
  return wrapped * resolution;
}

/**
 * Insolation (light intensity) at a field position. Day/night comes
 * from angular distance (toroidal, like every other field-position
 * comparison in this codebase) between `x` and the current sub-solar
 * longitude, via a cosine falloff clipped at `nightFloor` -- the
 * standard simplified insolation-vs-angle model, not a Earth-specific
 * assumption. Brightness scales with the real inverse-square of
 * `distanceToStar`, so this number genuinely depends on the N-body
 * orbit's current state, not just on rotation.
 *
 * When `axialTiltRadians` is omitted or 0, `y` is ignored (exact
 * historical behavior -- no axial tilt / latitude effect, no seasons
 * beyond the orbital distance term). When `axialTiltRadians` is
 * non-zero, `y` maps to planetary latitude in [-pi/2, +pi/2] and
 * spherical solar zenith geometry produces seasonal day-length and
 * flux gradients. See `InsolationOptions.axialTiltRadians`'s own
 * docblock for provenance.
 */
export function insolationAt(x: number, y: number, options: InsolationOptions): number {
  const { resolution, rotationPeriodTicks, tick, distanceToStar, referenceDistance } = options;
  const nightFloor = options.nightFloor ?? 0;
  const subSolar = subSolarLongitude(tick, rotationPeriodTicks, resolution);
  let delta = Math.abs(x - subSolar);
  if (delta > resolution / 2) delta = resolution - delta; // toroidal (shortest-path) angular distance
  const angleRadians = (delta / resolution) * 2 * Math.PI;

  const tilt = options.axialTiltRadians ?? 0;
  let dayNightFactor: number;
  if (tilt === 0) {
    dayNightFactor = Math.max(0, Math.cos(angleRadians));
  } else {
    // Map y in [0, resolution) to latitude [-pi/2, +pi/2] (north at high y).
    const latFrac = resolution > 1 ? (y + 0.5) / resolution - 0.5 : 0;
    const latitude = latFrac * Math.PI;
    const orbitalPhase = options.orbitalPhaseRadians ?? 0;
    const declination = tilt * Math.sin(orbitalPhase);
    const cosZenith =
      Math.sin(latitude) * Math.sin(declination) +
      Math.cos(latitude) * Math.cos(declination) * Math.cos(angleRadians);
    dayNightFactor = Math.max(0, cosZenith);
  }

  const distanceFactor = (referenceDistance / distanceToStar) ** 2;
  return Math.max(nightFloor, dayNightFactor * distanceFactor);
}

/**
 * Beer-Lambert canopy light attenuation. Returns irradiance reaching
 * below an overhead canopy of leaf-area index `leafAreaIndex` with
 * extinction coefficient `extinctionK` (default 0.55, standard
 * spherical-leaf-angle approximation).
 *
 * PROVENANCE: ported verbatim from the same source as
 * `axialTiltRadians` above -- needed by `@ecology/plants.ts` (part of
 * the `drive-web-w1` world-genesis chain) to compute how much light
 * reaches understory plants beneath taller ones.
 */
export function canopyLight(skyIrradiance: number, leafAreaIndex: number, extinctionK = 0.55): number {
  const sky = Math.max(0, skyIrradiance);
  const lai = Math.max(0, leafAreaIndex);
  const k = Math.max(0, extinctionK);
  return sky * Math.exp(-k * lai);
}
