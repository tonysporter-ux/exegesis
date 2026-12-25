import { createRng, gaussian, type RngStream, type Seed } from "../core/rng";

/**
 * The individual-based model (IBM) half of this lab: discrete herbivore
 * and predator organisms, each with their own inherited trait (an
 * attack-rate multiplier) and energy budget, stepped stochastically.
 * Every per-step rate used here is DERIVED from the same Holling Type
 * II / logistic terms as odeTarget.ts's Rosenzweig-MacArthur system --
 * not independently invented -- specifically so that, in expectation
 * over many individuals, this model's emergent aggregate behavior can
 * be checked against that ODE's prediction for the same parameters
 * (see docs/ARCHITECTURE.md for whether it actually matches).
 *
 * This is deliberately NON-SPATIAL (well-mixed/mass-action), matching
 * the ODE's own assumption -- the ODE has no spatial structure either,
 * so a first faithful calibration test should not introduce one. A
 * spatial version (with real foraging/flight movement, landscape-of-
 * fear predator avoidance) is a natural next step, but it would need a
 * different, spatial target to validate against, not this ODE -- that
 * is explicitly out of scope here, not forgotten.
 *
 * Simplifying conventions, stated plainly rather than buried:
 * - The resource R is a single shared scalar, not spatial -- consumed
 *   by all herbivores from one pool, exactly mirroring the ODE's R.
 * - Background mortality (m1, m2) is implemented as a per-individual,
 *   per-step death PROBABILITY (m*dt), not an energy mechanism --
 *   deliberately kept as the ODE's only mortality channel, rather than
 *   adding a second, independent starvation-death channel that the
 *   ODE has no equivalent of.
 * - Energy is used ONLY to gate reproduction (accumulate from
 *   foraging/predation, spend at a threshold to produce an offspring),
 *   not as an alternative death mechanism. This is the individual-level
 *   stand-in for the ODE's continuous "e*consumed" population growth
 *   term -- accumulated energy crossing a threshold is the discrete
 *   analog of continuous population growth.
 * - A predator's chance of catching a herbivore in one step is drawn
 *   directly from the Holling Type II rate (a2*H)/(1+a2*h2*H) * dt,
 *   i.e. the exact same per-capita predation rate the ODE assigns to
 *   each predator -- a catch is an explicit stochastic event (0 or 1
 *   per predator per step), not a continuous drain, because an
 *   individual herbivore is either caught or not.
 * - Offspring inherit their parent's trait plus Gaussian jitter
 *   (mutation), reusing the same gaussian() helper the colored-noise
 *   lab uses, clamped to stay positive (a negative attack rate is
 *   meaningless).
 *
 * A real finding from running this model (see docs/ARCHITECTURE.md):
 * with the mechanics above alone, a herbivore's attack rate is a pure
 * public good with no individual cost -- predation draws its victim
 * uniformly at random from survivors regardless of that herbivore's
 * own trait, so raising your own foraging rate raises your own energy
 * gain with zero marginal predation risk to you personally. Selection
 * then drives it up without bound (an uncapped arms race), which is
 * exactly what was measured. Two grounded trade-offs are added below
 * to close that gap, rather than an arbitrary penalty:
 * - EXPOSURE-WEIGHTED PREDATION: a predator's victim, among survivors,
 *   is drawn with probability proportional to the victim's own attack
 *   rate, not uniformly. This is the individual-level foraging/
 *   predation-risk trade-off from real behavioral ecology (Werner &
 *   Gilliam 1984's foraging-under-predation-risk framework; Lima &
 *   Dill 1990's review finding bolder/more active foragers measurably
 *   suffer higher predation) -- the same landscape-of-fear mechanism
 *   already named earlier in this project's design discussion for
 *   predator-avoidance behavior, now actually load-bearing. Aggregate
 *   predation pressure on the population is unchanged (still exactly
 *   the Holling-derived per-predator catch probability); only WHO gets
 *   caught, among survivors, now depends on their own trait.
 * - PURSUIT COST: a predator's own attack rate carries a real,
 *   continuous per-step energetic cost (not just on a successful
 *   catch), grounded in predator energetics literature finding
 *   high-intensity/high-speed hunting strategies measurably more
 *   metabolically expensive (e.g. Scantlebury et al. 2014 on cheetah
 *   hunting costs). The cost function itself is CONVEX (quadratic in
 *   attackRate), a deliberate, documented, invented convention, not an
 *   empirical measurement -- the cited literature establishes the
 *   qualitative trade-off, not this functional form. It was chosen for
 *   a specific, checked reason: a predator's marginal foraging BENEFIT
 *   from a higher attack rate is itself roughly LINEAR in attackRate
 *   in the Holling response's unsaturated regime, so a linear cost
 *   either dominates everywhere (crushing the population regardless of
 *   trait) or nowhere (no counter-selection at any scale) -- tried
 *   first and confirmed to fail exactly this way. A convex cost
 *   against a near-linear benefit guarantees an interior optimum (the
 *   standard trade-off-curve convention in adaptive-dynamics models,
 *   e.g. Abrams' work on evolving attack rates), unlike a herbivore's
 *   exposure-weighted predation risk above, which is already
 *   frequency-dependent (relative to the population's OWN attack-rate
 *   distribution) and so self-regulating without needing convexity.
 */

export interface EcosystemParams {
  readonly r: number;
  readonly K: number;
  readonly h1: number;
  readonly e1: number;
  readonly m1: number;
  readonly h2: number;
  readonly e2: number;
  readonly m2: number;
  /** Energy an offspring requires its parent to have accumulated before
   * it is born. */
  readonly herbivoreReproThreshold: number;
  readonly predatorReproThreshold: number;
  /** Fraction of the reproducing parent's energy passed to the
   * offspring (the rest is the cost of reproduction, simply spent). */
  readonly offspringEnergyShare: number;
  /** Standard deviation of the Gaussian mutation jitter applied to an
   * offspring's inherited attack-rate trait, as a fraction of the
   * parent's own value. */
  readonly mutationStdDevFraction: number;
  /** Energy a predator spends per unit time simply for maintaining its
   * own attack-rate trait (a metabolic pursuit cost), independent of
   * whether it catches anything this step: cost = coefficient *
   * attackRate^2 * dt (convex -- see module header for why). Zero
   * reproduces the original, uncosted trait. */
  readonly predatorPursuitCostCoefficient: number;
}

export interface Herbivore {
  readonly id: number;
  energy: number;
  /** This individual's own attack-rate trait (a1-equivalent) -- real
   * inherited variance, not a shared constant, per every herbivore. */
  attackRate: number;
}

export interface Predator {
  readonly id: number;
  energy: number;
  attackRate: number;
}

export interface EcosystemState {
  tick: number;
  resource: number;
  herbivores: Herbivore[];
  predators: Predator[];
}

function holling2(attackRate: number, handlingTime: number, density: number): number {
  return (attackRate * density) / (1 + attackRate * handlingTime * density);
}

/** Picks an index into `items`, weighted by `weight(item)` (roulette-wheel
 * selection). Every weight must be non-negative and at least one must be
 * positive. Falls back to the last index on floating-point edge cases
 * (the cumulative sum coming up just short of the drawn point). */
function pickWeightedIndex<T>(items: readonly T[], weight: (item: T) => number, rng: RngStream): number {
  const total = items.reduce((sum, item) => sum + weight(item), 0);
  if (total <= 0) return rng.nextInt(0, items.length - 1); // no signal left; fall back to uniform
  const draw = rng.next() * total;
  let cumulative = 0;
  for (let i = 0; i < items.length; i++) {
    cumulative += weight(items[i]!); // i < items.length, so this index exists
    if (draw < cumulative) return i;
  }
  return items.length - 1;
}

let nextId = 0;
function freshId(): number {
  return nextId++;
}

/** Resets the module-level id counter. ONLY for test isolation (so two
 * tests creating ecosystems don't see ids that depend on test order) --
 * real callers never need this since ids only need to be unique within
 * one run. */
export function resetIdCounterForTests(): void {
  nextId = 0;
}

export interface CreateEcosystemOptions {
  readonly seed: Seed;
  readonly initialResource: number;
  readonly initialHerbivoreCount: number;
  readonly initialPredatorCount: number;
  readonly baseHerbivoreAttackRate: number;
  readonly basePredatorAttackRate: number;
  /** Same role as mutationStdDevFraction, applied once to seed real
   * initial-population variance rather than starting every individual
   * as an identical clone. */
  readonly initialTraitStdDevFraction: number;
}

function jitteredTrait(base: number, stdDevFraction: number, rng: RngStream): number {
  const value = base * (1 + gaussian(rng) * stdDevFraction);
  return Math.max(1e-6, value); // a non-positive attack rate is meaningless
}

export function createEcosystem(options: CreateEcosystemOptions): EcosystemState {
  const rng = createRng(options.seed);
  const herbivores: Herbivore[] = Array.from({ length: options.initialHerbivoreCount }, () => ({
    id: freshId(),
    energy: 0,
    attackRate: jitteredTrait(options.baseHerbivoreAttackRate, options.initialTraitStdDevFraction, rng),
  }));
  const predators: Predator[] = Array.from({ length: options.initialPredatorCount }, () => ({
    id: freshId(),
    energy: 0,
    attackRate: jitteredTrait(options.basePredatorAttackRate, options.initialTraitStdDevFraction, rng),
  }));
  return { tick: 0, resource: options.initialResource, herbivores, predators };
}

export function stepEcosystem(
  state: EcosystemState,
  params: EcosystemParams,
  dt: number,
  rng: RngStream,
): EcosystemState {
  const herbivoreCount = state.herbivores.length;

  // 1. Herbivores forage from the shared resource pool. Each
  // individual's own attack-rate trait governs its own consumption and
  // energy gain -- real trait variance, not a shared constant.
  let totalConsumed = 0;
  const survivingHerbivores: Herbivore[] = [];
  for (const herbivore of state.herbivores) {
    const intake = holling2(herbivore.attackRate, params.h1, state.resource);
    totalConsumed += intake * dt;
    herbivore.energy += params.e1 * intake * dt;

    // Background mortality: a per-step death probability, directly
    // mirroring the ODE's m1*H term -- the ONLY death channel for
    // herbivores (see module header for why there's no separate
    // starvation mechanic).
    if (rng.next() < params.m1 * dt) continue; // dies, not carried forward
    survivingHerbivores.push(herbivore);
  }

  // 2. Resource updates once, from the shared pool (logistic growth
  // minus total consumption by every surviving-or-not herbivore this
  // step -- consumption happened before death is resolved, matching
  // the ODE where R and H evolve from the same instant's rates).
  const resourceGrowth = params.r * state.resource * (1 - state.resource / params.K);
  const nextResource = Math.max(0, state.resource + dt * resourceGrowth - totalConsumed);

  // 3. Predators attempt to catch a herbivore this step. Each
  // predator's catch probability is the exact Holling Type II rate
  // (using the CURRENT herbivore count as the density argument,
  // matching the ODE's H), applied as a genuine stochastic event.
  const afterPredation: Herbivore[] = [...survivingHerbivores];
  const survivingPredators: Predator[] = [];
  const ENERGY_PER_CATCH = 1; // see module header: a documented, invented unit convention
  for (const predator of state.predators) {
    const catchProbability = holling2(predator.attackRate, params.h2, herbivoreCount) * dt;
    if (afterPredation.length > 0 && rng.next() < catchProbability) {
      // Exposure-weighted victim selection (see module header): a
      // bolder/higher-attack-rate herbivore is proportionally more
      // likely to be the one caught, not a uniform draw.
      const victimIndex = pickWeightedIndex(afterPredation, (h) => h.attackRate, rng);
      afterPredation.splice(victimIndex, 1);
      predator.energy += params.e2 * ENERGY_PER_CATCH;
    }

    // Pursuit cost (see module header): maintaining a higher attack
    // rate costs energy every step, win or lose.
    predator.energy = Math.max(
      0,
      predator.energy - params.predatorPursuitCostCoefficient * predator.attackRate ** 2 * dt,
    );

    if (rng.next() < params.m2 * dt) continue; // background mortality
    survivingPredators.push(predator);
  }

  // 4. Reproduction: energy crossing the threshold produces one
  // offspring with a mutated, inherited trait.
  const finalHerbivores: Herbivore[] = [];
  for (const herbivore of afterPredation) {
    if (herbivore.energy >= params.herbivoreReproThreshold) {
      const offspringEnergy = herbivore.energy * params.offspringEnergyShare;
      herbivore.energy -= herbivore.energy * params.offspringEnergyShare; // reproduction's cost
      finalHerbivores.push({
        id: freshId(),
        energy: offspringEnergy,
        attackRate: jitteredTrait(herbivore.attackRate, params.mutationStdDevFraction, rng),
      });
    }
    finalHerbivores.push(herbivore);
  }

  const finalPredators: Predator[] = [];
  for (const predator of survivingPredators) {
    if (predator.energy >= params.predatorReproThreshold) {
      const offspringEnergy = predator.energy * params.offspringEnergyShare;
      predator.energy -= predator.energy * params.offspringEnergyShare;
      finalPredators.push({
        id: freshId(),
        energy: offspringEnergy,
        attackRate: jitteredTrait(predator.attackRate, params.mutationStdDevFraction, rng),
      });
    }
    finalPredators.push(predator);
  }

  return {
    tick: state.tick + 1,
    resource: nextResource,
    herbivores: finalHerbivores,
    predators: finalPredators,
  };
}
