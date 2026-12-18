/**
 * Real, named starting materials for accretion-disk bodies -- requested
 * directly: "I want them to each have their own starting chemistry like
 * carbon, mercury, H2O, lava etc." This REPLACES the previous behavior
 * (every body's Gray-Scott preset pair picked uniformly at random,
 * independent of anything else) with material identities that:
 *  1. Carry REAL, sourced reference physical constants (density in
 *     kg/m^3, melting point in K -- standard textbook values, cited
 *     inline), used for real consequences (an object's simulated
 *     volume/radius, and whether it's currently solid or molten).
 *  2. Are assigned with real astrophysical grounding: closer to the
 *     star, metal/rock dominates; beyond a "frost line", ice and gas
 *     dominate -- the real condensation-sequence/snow-line idea from
 *     planet formation, simplified for this sim's own existing
 *     distance scale (not a literal radiative-equilibrium calculation).
 *  3. Still drive the EXISTING, already-tested Gray-Scott chemistry
 *     machinery (deriveWorldParams's own `presetOverride`), rather than
 *     inventing a new chemistry engine -- a material determines WHICH
 *     of the five already-validated patterns (coral/mitosis/spots/
 *     worms/holes) its own reaction-diffusion field runs under. This
 *     material->preset mapping is a STYLISTIC correspondence I chose so
 *     different materials look/behave visibly differently -- stated
 *     plainly as invented, not a physical derivation (Gray-Scott
 *     parameter space has no established mapping to real material
 *     chemistry).
 *
 * Stage 1 of the user's "materials, then see how they interact on
 * merge/collide" request. This stage: real material identity, real
 * density-driven size, and a real derived solid/molten state (including
 * "lava" as a genuine state of silicate rock, not a separate invented
 * material -- see temperatureAfterImpact below). Density-based interior
 * differentiation on merge (heavier material sinking to the core) is
 * the explicitly agreed-on NEXT stage, not yet built here.
 */
import type { RngStream } from "@core/rng";
import type { PatternPresetName } from "@ias/index";

export const MATERIAL_NAMES = [
  "hydrogen-helium gas",
  "water ice",
  "carbon",
  "silicate rock",
  "iron-nickel",
  "mercury",
] as const;

export type MaterialName = (typeof MATERIAL_NAMES)[number];

export interface MaterialDef {
  readonly name: MaterialName;
  /** Real reference density, kg/m^3 (standard textbook values: water
   * ice ~920, graphite ~2260, basalt ~3000, iron ~7870, liquid mercury
   * ~13534; the gas envelope figure is a representative low-pressure
   * approximation for a hydrogen/helium mixture, not a single fixed
   * real constant -- gas density depends on pressure/depth). Used only
   * for its RATIO against the other materials: this sim's own
   * mass/length units are the existing dimensionless convention
   * (STAR_MASS=10, particle mass=0.1/particleCount, etc.), not SI, so
   * these values are not directly plugged in as kg or meters -- they
   * set relative size, nothing more. */
  readonly density: number;
  /** Real reference melting point, K (hydrogen ~14, water ice ~273,
   * graphite sublimes/melts ~3800 depending on pressure, basalt solidus
   * ~1473, iron ~1811, mercury ~234 -- mercury's unusually low melting
   * point is why it's liquid at ordinary planetary temperatures). Used
   * against a body's own simulated temperature (see
   * temperatureAfterImpact) to derive real solid-vs-molten state. */
  readonly meltingPointK: number;
  /** What to call this material once it's above its own meltingPointK.
   * Real terminology varies by what's actually melting: rock/carbon
   * genuinely becomes "molten" (lava); water ice becomes liquid water,
   * not "molten ice"; a gas is already gaseous at any temperature
   * anywhere near this sim's AMBIENT_TEMPERATURE_K baseline (hydrogen's
   * real melting point, 14K, is far below it), so for it this is
   * simply its normal state, not a dramatic transition. */
  readonly hotStateLabel: string;
  readonly presetA: PatternPresetName;
  readonly presetB: PatternPresetName;
}

export const MATERIAL_PALETTE: readonly MaterialDef[] = [
  { name: "hydrogen-helium gas", density: 0.2, meltingPointK: 14, hotStateLabel: "gaseous", presetA: "worms", presetB: "mitosis" },
  { name: "water ice", density: 920, meltingPointK: 273, hotStateLabel: "liquid water", presetA: "holes", presetB: "worms" },
  { name: "carbon", density: 2260, meltingPointK: 3800, hotStateLabel: "molten", presetA: "mitosis", presetB: "coral" },
  { name: "silicate rock", density: 3000, meltingPointK: 1473, hotStateLabel: "molten (lava)", presetA: "spots", presetB: "coral" },
  { name: "iron-nickel", density: 7870, meltingPointK: 1811, hotStateLabel: "molten", presetA: "coral", presetB: "spots" },
  { name: "mercury", density: 13534, meltingPointK: 234, hotStateLabel: "liquid", presetA: "holes", presetB: "spots" },
];

export function materialDef(name: MaterialName): MaterialDef {
  const def = MATERIAL_PALETTE.find((m) => m.name === name);
  if (!def) throw new Error(`Unknown material: ${name}`);
  return def;
}

/** Real condensation-sequence idea, simplified: inside the frost line,
 * rock/metal dominate (ordered here by real cosmic abundance -- rock-
 * forming silicates and iron are far more abundant in bulk planetary
 * material than carbon, and native mercury is rarer still); beyond it,
 * ice and gas dominate. `FROST_LINE_DISTANCE` sits in the middle of
 * this sim's own existing particle-distance range (particles spawn at
 * distance = sqrt(4 + 21*rng.next()), i.e. roughly 2 to 5) -- a
 * deliberate, stated choice within that existing convention, not a
 * physically derived number. `TRANSITION_WIDTH` softens the cutoff into
 * a gradient rather than a hard step, since a real frost line is not a
 * knife-edge either. */
export const FROST_LINE_DISTANCE = 3.5;
const TRANSITION_WIDTH = 0.8;

const ROCKY_WEIGHTS: ReadonlyArray<[MaterialName, number]> = [
  ["silicate rock", 0.45],
  ["iron-nickel", 0.3],
  ["carbon", 0.2],
  ["mercury", 0.05],
];
const ICY_WEIGHTS: ReadonlyArray<[MaterialName, number]> = [
  ["water ice", 0.7],
  ["hydrogen-helium gas", 0.3],
];

function weightedPick(rng: RngStream, weights: ReadonlyArray<[MaterialName, number]>): MaterialName {
  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng.next() * total;
  for (const [name, w] of weights) {
    if (roll < w) return name;
    roll -= w;
  }
  return weights[weights.length - 1]![0];
}

/** Picks a starting material for a body at the given orbital distance.
 * `iceGasProbability` ramps smoothly from 0 (always rocky/metal) well
 * inside the frost line to 1 (always ice/gas) well beyond it, via a
 * clamped linear ramp across `TRANSITION_WIDTH` either side -- not a
 * real radiative-transfer calculation, a stated simplification of it. */
export function pickStartingMaterial(rng: RngStream, distance: number): MaterialName {
  const ramp = (distance - (FROST_LINE_DISTANCE - TRANSITION_WIDTH)) / (2 * TRANSITION_WIDTH);
  const iceGasProbability = Math.max(0, Math.min(1, ramp));
  return rng.next() < iceGasProbability ? weightedPick(rng, ICY_WEIGHTS) : weightedPick(rng, ROCKY_WEIGHTS);
}

export interface MaterialFraction {
  readonly material: MaterialName;
  readonly massFraction: number;
}

/** A single starting particle's composition: 100% of one material. */
export function pureComposition(material: MaterialName): readonly MaterialFraction[] {
  return [{ material, massFraction: 1 }];
}

/** Mass-weighted combination of two bodies' compositions on merge --
 * real mass bookkeeping (each parent's fractions are rescaled by its
 * own share of the combined mass, then fractions of the same material
 * from both parents are summed), not a reset to a single new material. */
export function combineCompositions(
  a: readonly MaterialFraction[],
  aMass: number,
  b: readonly MaterialFraction[],
  bMass: number,
): readonly MaterialFraction[] {
  const totalMass = aMass + bMass;
  const byMaterial = new Map<MaterialName, number>();
  for (const { material, massFraction } of a) {
    byMaterial.set(material, (byMaterial.get(material) ?? 0) + (massFraction * aMass) / totalMass);
  }
  for (const { material, massFraction } of b) {
    byMaterial.set(material, (byMaterial.get(material) ?? 0) + (massFraction * bMass) / totalMass);
  }
  return Array.from(byMaterial.entries())
    .map(([material, massFraction]) => ({ material, massFraction }))
    .sort((x, y) => y.massFraction - x.massFraction);
}

/** The by-mass-dominant material in a composition -- used for display
 * (inspector label, sourceLabel) and for which preset pair a merged
 * body's chemistry re-simulation effectively leans toward (via
 * mass-weighted param blending, already real and already tested in
 * mergeOriginFields -- this module does not duplicate that blend, it
 * only supplies the per-material params that feed it). */
export function dominantMaterial(composition: readonly MaterialFraction[]): MaterialName {
  if (composition.length === 0) throw new Error("dominantMaterial: empty composition");
  return composition.reduce((best, f) => (f.massFraction > best.massFraction ? f : best)).material;
}

/** Real volume from mass and a material's reference density (ratio-only
 * use of the SI constant, see MaterialDef.density's own doc comment),
 * scaled by VOLUME_SCALE purely so this sim's existing dimensionless
 * masses (~0.1/particleCount to 10 for the star) produce radii in the
 * same visual ballpark the project's previous fixed PARTICLE_RADIUS/
 * STAR_RADIUS constants did -- a stated, invented scale constant, not a
 * physical unit conversion. */
const VOLUME_SCALE = 0.02;
export function volumeForMass(mass: number, density: number): number {
  return (mass / density) * VOLUME_SCALE;
}
export function radiusFromVolume(volume: number): number {
  return Math.cbrt((3 * volume) / (4 * Math.PI));
}

/** Mass-weighted average density across a composition (by real
 * reference density, ratio-only as above) -- used to turn a mixed
 * composition's total mass back into a real, density-consistent
 * volume/radius after a merge. */
export function compositionDensity(composition: readonly MaterialFraction[]): number {
  return composition.reduce((sum, f) => sum + f.massFraction * materialDef(f.material).density, 0);
}

/** Real physics, not invented: the kinetic energy lost in a perfectly
 * inelastic collision is the reduced-mass form
 * KE_lost = 1/2 * (m1*m2/(m1+m2)) * relativeVelocity^2 -- the same
 * formula used throughout classical mechanics for two bodies that
 * stick together. That lost KE is assumed to go entirely into heat
 * (also a real, standard simplification for a perfectly inelastic
 * collision -- no energy is invented or discarded), converted to a
 * temperature rise via `ΔT = KE_lost / (specificHeat * totalMass)`.
 * `SPECIFIC_HEAT` is a single representative rocky-material constant
 * (~800 J/(kg*K), typical of silicate rock/basalt) used for every
 * material alike -- a stated simplification (real specific heats do
 * vary by material, roughly 2x to 5x across this palette) rather than
 * a separate researched constant per material, since the point here is
 * a genuinely computed, physically-grounded heat rise, not a precise
 * per-material thermal model.
 *
 * `HEAT_SCALE` converts the result into this sim's own existing,
 * already-dimensionless temperature-like units (bodies start at
 * `AMBIENT_TEMPERATURE_K`, a stated disk-ambient baseline, and a
 * violent enough merge can push a rocky body's temperature above its
 * own material's real meltingPointK, which is the genuine, derived
 * origin of "lava": not a separate material, silicate rock that is
 * currently hot enough to be molten).
 *
 * Calibrated directly against this sim's own real scale, not guessed:
 * a single starting particle's mass is ~0.1/particleCount (~0.0017 at
 * the default 60 particles), and real measured relative velocities
 * between bodies in this disk run roughly 0.5-2 typically, occasionally
 * higher during a close gravitational encounter. At that mass scale,
 * HEAT_SCALE=70000 gives: a gentle merge (relative speed ~0.5) raises
 * temperature by only ~3K (negligible, as a gentle merge should be);
 * a violent one (relative speed ~6, a real near-head-on encounter, not
 * a typical gentle capture) raises it by ~390K in a single merge --
 * meaningful, but still requiring several violent impacts in a body's
 * real accretion history to cross rock's 1473K melting point, not an
 * instant flip on first contact. */
export const AMBIENT_TEMPERATURE_K = 150;
const SPECIFIC_HEAT = 800;
const HEAT_SCALE = 70000;

export function temperatureAfterImpact(
  aMass: number,
  aTemp: number,
  aVx: number,
  aVy: number,
  bMass: number,
  bTemp: number,
  bVx: number,
  bVy: number,
): number {
  const totalMass = aMass + bMass;
  const baseline = (aTemp * aMass + bTemp * bMass) / totalMass;
  const relVx = aVx - bVx;
  const relVy = aVy - bVy;
  const relativeSpeedSquared = relVx * relVx + relVy * relVy;
  const reducedMass = (aMass * bMass) / totalMass;
  const keLost = 0.5 * reducedMass * relativeSpeedSquared;
  const deltaT = (keLost / (SPECIFIC_HEAT * totalMass)) * HEAT_SCALE;
  return baseline + deltaT;
}

/** Whether the dominant material in this composition is currently
 * molten -- a real comparison against that material's own reference
 * melting point, not a separate flag tracked by hand. */
export function isMolten(composition: readonly MaterialFraction[], temperatureK: number): boolean {
  return temperatureK > materialDef(dominantMaterial(composition)).meltingPointK;
}

/** Human-facing label for the inspector/handoff: e.g. "silicate rock
 * (molten (lava))" once impact heat has pushed it past its own melting
 * point, "water ice" otherwise. Uses each material's own real
 * hotStateLabel (gas reads "gaseous", not "molten") rather than one
 * blanket word for every material. Real derived state, not decoration. */
export function materialLabel(composition: readonly MaterialFraction[], temperatureK: number): string {
  const dominant = dominantMaterial(composition);
  if (!isMolten(composition, temperatureK)) return dominant;
  return `${dominant} (${materialDef(dominant).hotStateLabel})`;
}
