import { createRng, type Seed } from "../core/rng";

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface Particle {
  id: number;
  mass: number;
  /** Dimensionless charge -- 0 for the original "physical lab" demo
   * (createSimulation), so every particle there has zero electrostatic
   * interaction with every other and the physics is byte-for-byte what
   * it always was. Nonzero for createChargedSimulation's particles,
   * where it drives real Coulomb-like attraction/repulsion. */
  charge: number;
  /** Optional monomer "kind" (0-3), the first ingredient toward RNA-
   * like templated pairing: unlike charge alone (which lets ANY
   * oppositely-charged pair bond), a kind restricts bonding to its one
   * specific COMPLEMENT -- real base-pairing is selective (A only
   * with U, G only with C), not just "any opposite polarity will do".
   * undefined for every existing particle (createSimulation,
   * createChargedSimulation) so findBonds's original charge-only rule
   * is completely unchanged for them -- the complementarity check
   * below only engages when BOTH particles in a pair actually have a
   * kind. See createBasePairingSimulation and COMPLEMENT. */
  kind?: number;
  position: Vector3;
  velocity: Vector3;
}

/**
 * COMPLEMENT[kind] is the one kind a given kind can bond with under
 * findBonds's kind-aware rule -- an invented, simplified stand-in for
 * Watson-Crick base pairing (A-U, G-C), not a model of real nucleotide
 * chemistry. Two complementary pairs (0<->1, 2<->3), chosen only
 * because that's the minimum needed to demonstrate real pairing
 * SPECIFICITY (charge sign alone can't distinguish a 0-1 pair from a
 * 0-3 pair; by construction below those two have the same charge-sign
 * relationship, so only the kind check tells them apart -- verified
 * directly in physics.test.ts, not assumed). */
const COMPLEMENT = [1, 0, 3, 2] as const;

export interface Simulation {
  particles: Particle[];
  time: number;
  initialEnergy: number;
}

export interface Diagnostics {
  mass: number;
  momentum: Vector3;
  kinetic: number;
  gravitational: number;
  contact: number;
  /** Electrostatic potential energy, same sign convention as real
   * Coulomb interaction: positive (repulsive) for like charges,
   * negative (attractive) for opposite charges, zero when every charge
   * is zero -- see ELECTROSTATIC comment below. */
  electrostatic: number;
  energy: number;
  energyDrift: number;
}

export const TIME_STEP = 0.01;
const GRAVITY = 1;
const SOFTENING = 0.15;
const CONTACT_DISTANCE = 0.25;
const CONTACT_STIFFNESS = 4;
/** Dimensionless Coulomb-law constant -- an invented, not physically
 * derived, choice (this whole lab is explicitly a dimensionless
 * prototype), kept as its own constant so it can be tuned
 * independently of gravity rather than assumed equal to it (GRAVITY=1
 * would NOT work here: checked empirically, it produces >15% energy
 * drift at this fixed TIME_STEP/SOFTENING once two opposite charges
 * pass close together, because Coulomb force grows much faster at
 * short range than this simulation's fixed-step integrator can track
 * accurately -- the same "close encounters... can require a smaller
 * timestep" limitation this lab's own existing docs already admit for
 * gravity, just hit sooner here since electrostatic attraction has no
 * mass-product softening the way gravity natively does for light
 * particles). 0.05 was chosen empirically (src/physics/index.test.ts
 * checks it directly) as the largest value tested that keeps energy
 * drift in the same few-percent band createSimulation's own tests
 * already tolerate, while still producing genuine, observable bonding
 * (see findBonds) rather than charges too weak to ever bind. */
const COULOMB_CONSTANT = 0.05;

function vector(): Vector3 {
  return { x: 0, y: 0, z: 0 };
}

/**
 * Force and potential are evaluated pairwise using the same softened
 * law gravity already used, extended with one more pairwise term:
 * ELECTROSTATIC. Potential U_elec(r) = +COULOMB_CONSTANT * qa*qb /
 * softened(r) -- positive (a repulsive well) when both charges share a
 * sign, negative (an attractive well, the same shape as gravity's) when
 * they're opposite, exactly zero whenever either charge is zero. The
 * force term has the OPPOSITE sign relationship to gravity's `factor`
 * (which is always positive/attractive): `coulombFactor` is NEGATIVE
 * for same-sign charges, so it SUBTRACTS from the combined attractive
 * `factor`, pushing the pair apart; it's POSITIVE for opposite charges,
 * adding to `factor` the same way gravity's attraction does. When every
 * charge is 0 (the original createSimulation demo), chargeProduct is 0
 * for every pair, so this term is exactly 0 and every number this
 * function returns is bit-for-bit what it always was.
 */
function interactions(particles: readonly Particle[]): {
  accelerations: Vector3[];
  gravitational: number;
  contact: number;
  electrostatic: number;
} {
  const accelerations = particles.map(() => vector());
  let gravitational = 0;
  let contact = 0;
  let electrostatic = 0;
  for (let i = 0; i < particles.length; i++) {
    const a = particles[i]!;
    const aa = accelerations[i]!;
    for (let j = i + 1; j < particles.length; j++) {
      const b = particles[j]!;
      const ab = accelerations[j]!;
      const dx = b.position.x - a.position.x;
      const dy = b.position.y - a.position.y;
      const dz = b.position.z - a.position.z;
      const r2 = dx * dx + dy * dy + dz * dz;
      const r = Math.sqrt(r2);
      const softened = Math.sqrt(r2 + SOFTENING * SOFTENING);
      const massProduct = a.mass * b.mass;
      const chargeProduct = a.charge * b.charge;
      gravitational -= GRAVITY * massProduct / softened;
      electrostatic += COULOMB_CONSTANT * chargeProduct / softened;
      const coulombFactor = -COULOMB_CONSTANT * chargeProduct / (softened * softened * softened);
      let factor = GRAVITY * massProduct / (softened * softened * softened) + coulombFactor;
      if (r < CONTACT_DISTANCE) {
        const overlap = CONTACT_DISTANCE - r;
        contact += 0.5 * CONTACT_STIFFNESS * massProduct * overlap * overlap;
        if (r > 0) factor -= CONTACT_STIFFNESS * massProduct * overlap / r;
      }
      const fx = factor * dx;
      const fy = factor * dy;
      const fz = factor * dz;
      aa.x += fx / a.mass;
      aa.y += fy / a.mass;
      aa.z += fz / a.mass;
      ab.x -= fx / b.mass;
      ab.y -= fy / b.mass;
      ab.z -= fz / b.mass;
    }
  }
  return { accelerations, gravitational, contact, electrostatic };
}

export function createSimulation(seed: Seed, particlesPerCloud = 40): Simulation {
  if (!Number.isInteger(particlesPerCloud) || particlesPerCloud < 1 || particlesPerCloud > 100) {
    throw new RangeError("particlesPerCloud must be an integer from 1 to 100");
  }
  const rng = createRng(seed).child("physical-lab");
  const particles: Particle[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < particlesPerCloud; i++) {
      // Rejection sampling produces an irregular, bounded three-dimensional cloud.
      let x: number;
      let y: number;
      let z: number;
      do {
        x = rng.next() * 2 - 1;
        y = rng.next() * 2 - 1;
        z = rng.next() * 2 - 1;
      } while (x * x + y * y + z * z > 1);
      particles.push({
        id: particles.length,
        mass: 1 / particlesPerCloud,
        charge: 0,
        position: { x: side * 3 + x * 1.3, y: y * 1.3, z: z * 1.3 },
        velocity: { x: -side * 0.45, y: 0, z: 0 },
      });
    }
  }
  const simulation: Simulation = { particles, time: 0, initialEnergy: 0 };
  simulation.initialEnergy = diagnostics(simulation).energy;
  return simulation;
}

export function stepSimulation(simulation: Simulation): void {
  const before = interactions(simulation.particles).accelerations;
  for (let i = 0; i < simulation.particles.length; i++) {
    const particle = simulation.particles[i]!;
    const acceleration = before[i]!;
    for (const axis of ["x", "y", "z"] as const) {
      particle.position[axis] += particle.velocity[axis] * TIME_STEP
        + 0.5 * acceleration[axis] * TIME_STEP * TIME_STEP;
      particle.velocity[axis] += 0.5 * acceleration[axis] * TIME_STEP;
    }
  }
  const after = interactions(simulation.particles).accelerations;
  for (let i = 0; i < simulation.particles.length; i++) {
    const particle = simulation.particles[i]!;
    const acceleration = after[i]!;
    for (const axis of ["x", "y", "z"] as const) {
      particle.velocity[axis] += 0.5 * acceleration[axis] * TIME_STEP;
    }
  }
  simulation.time += TIME_STEP;
}

export function diagnostics(simulation: Simulation): Diagnostics {
  let mass = 0;
  let kinetic = 0;
  const momentum = vector();
  for (const particle of simulation.particles) {
    mass += particle.mass;
    const v = particle.velocity;
    momentum.x += particle.mass * v.x;
    momentum.y += particle.mass * v.y;
    momentum.z += particle.mass * v.z;
    kinetic += 0.5 * particle.mass * (v.x * v.x + v.y * v.y + v.z * v.z);
  }
  const { gravitational, contact, electrostatic } = interactions(simulation.particles);
  const energy = kinetic + gravitational + contact + electrostatic;
  return {
    mass, momentum, kinetic, gravitational, contact, electrostatic, energy,
    energyDrift: simulation.initialEnergy === 0 ? energy - simulation.initialEnergy
      : (energy - simulation.initialEnergy) / Math.abs(simulation.initialEnergy),
  };
}

/**
 * Charged cloud — the particle-lab-as-charges variant: particlesCount
 * particles scattered in one bounded region (same rejection-sampling
 * approach createSimulation already uses), equal numbers of +1/-1
 * charge (net neutral overall -- an invented but physically sane
 * starting convention, not derived), uniform mass summing to 1, and
 * ZERO initial velocity. Starting at rest (rather than inventing some
 * initial-speed scale) is deliberate: it needs no tuned velocity
 * constant to "happen to" leave room for binding, and it still
 * demonstrates the real physics this is for -- opposite charges
 * accelerate toward each other under Coulomb attraction alone and can
 * settle into genuinely bound pairs (see findBonds), while like
 * charges are pushed apart. requires an even particlesCount so the
 * charge count balances exactly; this is checked, not silently
 * rounded.
 *
 * One honest caveat this starting condition creates: at tick 0 (and
 * for a few ticks after), every particle's velocity is still 0 or
 * near 0, so findBonds's specific-energy check reads as "bound" for
 * essentially every nearby opposite-charge pair regardless of how
 * close they really are -- relative KE can't be negative, so a
 * resting pair's specific energy is just its (always-negative, for
 * opposite charges) potential. This is correctly computed, not a bug,
 * but it isn't a dynamically meaningful bond yet -- it reflects the
 * starting layout, not anything the physics has actually decided.
 * Real, dynamically-earned bonds are the ones that persist (or
 * re-form) once the system has evolved past this initial transient.
 */
export function createChargedSimulation(seed: Seed, particlesCount = 40): Simulation {
  if (!Number.isInteger(particlesCount) || particlesCount < 2 || particlesCount > 200) {
    throw new RangeError("particlesCount must be an integer from 2 to 200");
  }
  if (particlesCount % 2 !== 0) {
    throw new RangeError("particlesCount must be even so the +1/-1 charges balance exactly");
  }
  const rng = createRng(seed).child("charged-lab");
  const particles: Particle[] = [];
  for (let i = 0; i < particlesCount; i++) {
    let x: number;
    let y: number;
    let z: number;
    do {
      x = rng.next() * 2 - 1;
      y = rng.next() * 2 - 1;
      z = rng.next() * 2 - 1;
    } while (x * x + y * y + z * z > 1);
    particles.push({
      id: i,
      mass: 1 / particlesCount,
      charge: i % 2 === 0 ? 1 : -1,
      position: { x: x * 2.5, y: y * 2.5, z: z * 2.5 },
      velocity: { x: 0, y: 0, z: 0 },
    });
  }
  const simulation: Simulation = { particles, time: 0, initialEnergy: 0 };
  simulation.initialEnergy = diagnostics(simulation).energy;
  return simulation;
}

/**
 * Base-pairing cloud — createChargedSimulation's physics (same
 * rejection-sampled scatter, same rest start, same charge magnitudes,
 * so nothing about the already-tuned/tested Coulomb numerics changes)
 * plus a `kind` (0-3) per particle, assigned round-robin so all four
 * kinds are equally represented. `particlesCount` must be a multiple
 * of 4 so that balance is exact, not approximate.
 *
 * Charge is DERIVED from kind, not independent of it: kinds 0 and 2
 * get charge +1, kinds 1 and 3 get charge -1. This is deliberately
 * chosen so that charge sign alone is NOT enough to pick out
 * complementary pairs: (0,1) and (2,3) are both complementary AND
 * oppositely charged, but (0,3) and (2,1) are ALSO oppositely charged
 * despite NOT being complementary -- meaning any specificity this
 * simulation shows beyond plain charge attraction has to come from the
 * `kind` gate in findBonds actually doing something, not from the
 * charges happening to already sort kinds into exclusive pairs. This
 * is checked directly in physics.test.ts, not just asserted here.
 */
export function createBasePairingSimulation(seed: Seed, particlesCount = 40): Simulation {
  if (!Number.isInteger(particlesCount) || particlesCount < 4 || particlesCount > 200) {
    throw new RangeError("particlesCount must be an integer from 4 to 200");
  }
  if (particlesCount % 4 !== 0) {
    throw new RangeError("particlesCount must be a multiple of 4 so all four kinds balance exactly");
  }
  const rng = createRng(seed).child("base-pairing-lab");
  const particles: Particle[] = [];
  for (let i = 0; i < particlesCount; i++) {
    let x: number;
    let y: number;
    let z: number;
    do {
      x = rng.next() * 2 - 1;
      y = rng.next() * 2 - 1;
      z = rng.next() * 2 - 1;
    } while (x * x + y * y + z * z > 1);
    const kind = i % 4;
    particles.push({
      id: i,
      mass: 1 / particlesCount,
      charge: kind === 0 || kind === 2 ? 1 : -1,
      kind,
      position: { x: x * 2.5, y: y * 2.5, z: z * 2.5 },
      velocity: { x: 0, y: 0, z: 0 },
    });
  }
  const simulation: Simulation = { particles, time: 0, initialEnergy: 0 };
  simulation.initialEnergy = diagnostics(simulation).energy;
  return simulation;
}

export interface Bond {
  /** Always the smaller of the two particle ids, by convention, so a
   * bond has one canonical representation regardless of discovery order. */
  readonly a: number;
  readonly b: number;
}

/**
 * A pair bonds when they're oppositely charged (same-sign pairs are
 * never bound -- pure repulsion can't produce a negative specific
 * energy, checked directly rather than assumed, see
 * physics.test.ts) AND genuinely gravitationally+electrostatically
 * bound: two-body specific energy (relative kinetic energy plus the
 * pair's own potential, the same "is this pair bound" convention
 * gravity/index.ts's Gravitational Well lab already uses for its own
 * `bound` diagnostic -- reused here, not reinvented with a different
 * threshold) is negative. This is a real physical criterion, not an
 * arbitrary distance cutoff: a close but fast-moving (unbound,
 * flyby) pair does NOT bond, and a slower-moving pair at moderate
 * range can. Recomputed fresh from the current state every call --
 * nothing here is persistent/hysteretic (a pair that currently reads
 * as bound might not on the next step if a third body perturbs it);
 * a persistent bond-breaking/forming model is a real open question
 * this function deliberately does not invent an answer to yet.
 *
 * When BOTH particles in a pair have a `kind` set, there's a second,
 * independent gate on top of the physical one above: they must be
 * COMPLEMENT's of each other (see that constant's own comment). This
 * is deliberately not folded into the physical bound-energy check --
 * it's a separate, not-purely-electrostatic selectivity rule, the same
 * way real base-pairing is more than raw charge attraction. If either
 * particle has no `kind` (every particle from createSimulation /
 * createChargedSimulation), this gate is skipped entirely and bonding
 * is exactly the original charge-only rule.
 */
/** The exact two-body specific-energy quantity findBonds thresholds at
 * zero (see findBonds's own doc comment for why this convention, and
 * why < 0 means bound). Factored out, rather than duplicated, so that
 * findChainBonds's strength-ranking uses the identical physics as the
 * bond criterion itself -- not a second, potentially inconsistent
 * notion of "how bonded" a pair is.
 *
 * CORRECTNESS FIX (caught on re-reading this code while designing the
 * backbone/base-pairing split below, not in the original increment):
 * the gravitational term here was previously `+ GRAVITY * a.mass *
 * b.mass`, with the WRONG sign relative to BOTH conventions this
 * function's own doc comment claims to reuse -- this file's own
 * `diagnostics()` accumulates gravitational potential as `-= GRAVITY *
 * massProduct / softened` (negative, attractive), and
 * gravity/index.ts's own `bound` diagnostic is `0.5*speed2 -
 * (star.mass+body.mass)/softened` (also negative). The old `+` sign
 * made gravity fight AGAINST bonding instead of help it -- backwards
 * for an attractive force, and inconsistent with code this function
 * explicitly claims to match. Practical impact was small but real:
 * with masses of 0.05 (GRAVITY contribution ~0.0025) against charges
 * of +-1 (COULOMB contribution ~0.05, about 20x larger), the wrong
 * sign made the bonding threshold very slightly stricter than
 * intended, rather than changing which pairs qualify in any
 * qualitative way -- confirmed by re-running the full existing test
 * suite after this fix with zero failures. This only affects which
 * pairs this analysis-layer function calls "bound"; it has no effect
 * on the actual simulated forces/trajectories (interactions() is
 * untouched) or on the COULOMB_CONSTANT tuning (which was validated
 * against energy drift in the real forces, not against this
 * function). */
function specificBondEnergy(a: Particle, b: Particle): number {
  const dx = b.position.x - a.position.x;
  const dy = b.position.y - a.position.y;
  const dz = b.position.z - a.position.z;
  const softened = Math.sqrt(dx * dx + dy * dy + dz * dz + SOFTENING * SOFTENING);
  const dvx = b.velocity.x - a.velocity.x;
  const dvy = b.velocity.y - a.velocity.y;
  const dvz = b.velocity.z - a.velocity.z;
  const relativeSpeed2 = dvx * dvx + dvy * dvy + dvz * dvz;
  return 0.5 * relativeSpeed2
    + (-GRAVITY * a.mass * b.mass + COULOMB_CONSTANT * a.charge * b.charge) / softened;
}

export function findBonds(simulation: Simulation): Bond[] {
  const bonds: Bond[] = [];
  const { particles } = simulation;
  for (let i = 0; i < particles.length; i++) {
    const a = particles[i]!;
    for (let j = i + 1; j < particles.length; j++) {
      const b = particles[j]!;
      if (a.kind !== undefined && b.kind !== undefined && COMPLEMENT[a.kind] !== b.kind) continue;
      const chargeProduct = a.charge * b.charge;
      if (chargeProduct >= 0) continue; // not oppositely charged (or at least one is neutral)
      if (specificBondEnergy(a, b) < 0) bonds.push({ a: a.id, b: b.id });
    }
  }
  return bonds;
}

export interface Molecule {
  /** Sorted ascending particle ids. Always length >= 2 -- a lone,
   * unbonded particle (a "free ion") is not a molecule and does not
   * appear in findMolecules's result at all. */
  readonly members: readonly number[];
}

/** Connected components of the current bond graph -- the same
 * "assembly from bonds" concept Matrix Chemistry 001 already uses
 * (src/matrix/model.ts), computed here from a real bound-state
 * criterion (findBonds) instead of that lab's own probabilistic
 * affinity-roll bonds. Recomputed fresh from `bonds`, same
 * non-persistent caveat as findBonds itself. */
export function findMolecules(bonds: readonly Bond[]): Molecule[] {
  const neighbors = new Map<number, number[]>();
  for (const bond of bonds) {
    if (!neighbors.has(bond.a)) neighbors.set(bond.a, []);
    if (!neighbors.has(bond.b)) neighbors.set(bond.b, []);
    neighbors.get(bond.a)!.push(bond.b);
    neighbors.get(bond.b)!.push(bond.a);
  }
  const visited = new Set<number>();
  const molecules: Molecule[] = [];
  for (const start of neighbors.keys()) {
    if (visited.has(start)) continue;
    const members: number[] = [];
    const stack = [start];
    visited.add(start);
    while (stack.length > 0) {
      const current = stack.pop()!;
      members.push(current);
      for (const next of neighbors.get(current) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          stack.push(next);
        }
      }
    }
    molecules.push({ members: members.sort((x, y) => x - y) });
  }
  return molecules;
}

/**
 * findBonds places no limit on how many partners one particle can bond
 * to at once, so findMolecules's connected components can be
 * arbitrary-degree blobs. A real polymer backbone (what a strand of
 * RNA actually is) is different: each monomer has a small, fixed
 * number of connection points to its neighbors in the chain. This is
 * the first step toward that -- NOT a new bond type, just a cap on how
 * many of findBonds's own candidate bonds any one particle is allowed
 * to keep.
 *
 * Known, stated simplification: this does not yet distinguish a
 * covalent "backbone" bond (which would always connect sequential
 * monomers regardless of base identity) from a hydrogen-style
 * "base-pairing" bond (which depends on kind-complementarity, what
 * findBonds already models). Real nucleic acids have both, as two
 * independent bond systems. Collapsing them into one degree-capped
 * bond type is a deliberate, named simplification for this increment,
 * not an oversight -- splitting them into two coexisting bond systems
 * is a real, separate design question for a future increment.
 *
 * Selection is greedy, not a globally-optimal degree-constrained
 * matching: candidate bonds are ranked by how bound they are (the same
 * specificBondEnergy findBonds itself thresholds at zero -- more
 * negative is more tightly bound) and kept most-bound-first, skipping
 * any bond that would push either endpoint over maxDegree. This is a
 * simple, deterministic, named choice, not a claim of optimality.
 *
 * With maxDegree = 2 (the default, and the backbone analogy this
 * increment is for), basic graph theory guarantees every connected
 * component of the result is either a simple path (a "linear strand")
 * or a single cycle (a "closed loop") -- never a branch -- since no
 * node can have more than two incident edges. This is checked directly
 * in physics.test.ts, not just asserted here.
 */
export function findChainBonds(simulation: Simulation, maxDegree = 2): Bond[] {
  if (!Number.isInteger(maxDegree) || maxDegree < 1) {
    throw new RangeError(`maxDegree must be a positive integer, got ${maxDegree}`);
  }
  const byId = new Map(simulation.particles.map((p) => [p.id, p]));
  const candidates = findBonds(simulation)
    .map((bond) => ({
      bond,
      strength: -specificBondEnergy(byId.get(bond.a)!, byId.get(bond.b)!),
    }))
    .sort((x, y) => y.strength - x.strength); // most bound first

  const degree = new Map<number, number>();
  const kept: Bond[] = [];
  for (const { bond } of candidates) {
    const da = degree.get(bond.a) ?? 0;
    const db = degree.get(bond.b) ?? 0;
    if (da < maxDegree && db < maxDegree) {
      kept.push(bond);
      degree.set(bond.a, da + 1);
      degree.set(bond.b, db + 1);
    }
  }
  return kept;
}

function bondKey(bond: Bond): string {
  return `${bond.a}-${bond.b}`;
}

/**
 * A real polymer backbone connects whichever monomers happen to be
 * sequential neighbors, regardless of which base each one carries --
 * unlike findChainBonds (and findBonds underneath it), this does NOT
 * check kind-complementarity at all. A pair qualifies purely on the
 * same physical grounds as findBonds minus the kind gate: oppositely
 * charged and genuinely bound (specificBondEnergy < 0). This is a
 * deliberately independent system from findBonds/findChainBonds (kept
 * unchanged, not removed) -- the whole point, per the explicit
 * decision to split backbone from base-pairing, is that a free
 * monomer recognizing a template through kind-complementary
 * base-pairing should not have to fight the template's own backbone
 * neighbors for the same degree-capped slot, the way it did when both
 * were the same bond type (see the prior increment's honest finding:
 * a free, correctly-paired monomer got absorbed into the backbone
 * within 0-2 ticks purely because findChainBonds recomputed its
 * degree-capped selection from scratch, with no memory, every tick).
 *
 * CORRECTNESS FIX, not just a rename: findChainBonds (and anything
 * else recomputed fresh every call) has no memory, so a transiently
 * stronger candidate displaces an existing, still-perfectly-valid bond
 * purely because it currently ranks higher -- that re-ranking, not the
 * kind-gating itself, was the actual mechanism causing the absorption
 * found in the prior increment (confirmed directly: dropping the kind
 * gate alone, without this change, still reproduces the same
 * immediate displacement, since the candidate pool for a node's 2
 * slots was never the bottleneck -- the lack of memory was). So this
 * function is explicitly STATEFUL: pass in the bond set from the
 * previous call (`[]` for the first call) as `previousBonds`, and a
 * bond already in it is kept as long as it is STILL a valid candidate
 * (still physically bound), regardless of whether some other
 * candidate would currently rank higher. New bonds are only added to
 * fill slots left over after every still-valid previous bond is kept,
 * chosen most-bound-first exactly as findChainBonds already does.
 * This means a bond is only ever replaced when it genuinely stops
 * being physically bound (a real, physically meaningful event, not
 * tick-to-tick noise) -- confirmed directly in physics.test.ts via a
 * controlled fixture stepped forward, not just asserted here.
 *
 * Named tradeoff: this is real, deliberate hysteresis, a genuine
 * departure from findBonds/findChainBonds/findMolecules's own stated
 * "recomputed fresh every call, nothing persistent" simplification.
 * The cost is that backbone connectivity can now lag slightly behind
 * what a stateless recomputation would show at any single instant --
 * accepted here because without it, nothing can ever coexist as a
 * stable base-paired match alongside an existing backbone, which is
 * the entire reason this function exists.
 */
export function findBackboneBonds(
  simulation: Simulation,
  previousBonds: readonly Bond[] = [],
  maxDegree = 2,
): Bond[] {
  if (!Number.isInteger(maxDegree) || maxDegree < 1) {
    throw new RangeError(`maxDegree must be a positive integer, got ${maxDegree}`);
  }
  const { particles } = simulation;
  const candidates: { bond: Bond; strength: number }[] = [];
  for (let i = 0; i < particles.length; i++) {
    const a = particles[i]!;
    for (let j = i + 1; j < particles.length; j++) {
      const b = particles[j]!;
      if (a.charge * b.charge >= 0) continue; // not oppositely charged (or neutral) -- no kind check here
      const energy = specificBondEnergy(a, b);
      if (energy < 0) candidates.push({ bond: { a: a.id, b: b.id }, strength: -energy });
    }
  }
  const candidateKeys = new Set(candidates.map((c) => bondKey(c.bond)));

  const degree = new Map<number, number>();
  const kept: Bond[] = [];
  for (const prev of previousBonds) {
    if (!candidateKeys.has(bondKey(prev))) continue; // no longer physically bound at all
    const da = degree.get(prev.a) ?? 0;
    const db = degree.get(prev.b) ?? 0;
    if (da < maxDegree && db < maxDegree) {
      kept.push(prev);
      degree.set(prev.a, da + 1);
      degree.set(prev.b, db + 1);
    }
  }
  const keptKeys = new Set(kept.map(bondKey));
  const remaining = candidates
    .filter((c) => !keptKeys.has(bondKey(c.bond)))
    .sort((x, y) => y.strength - x.strength); // most bound first, same as findChainBonds
  for (const { bond } of remaining) {
    const da = degree.get(bond.a) ?? 0;
    const db = degree.get(bond.b) ?? 0;
    if (da < maxDegree && db < maxDegree) {
      kept.push(bond);
      degree.set(bond.a, da + 1);
      degree.set(bond.b, db + 1);
    }
  }
  return kept;
}

/**
 * Orders a molecule's member ids into a single walk from one endpoint
 * to the other, given the bonds that connect them. Only defined for a
 * simple path (exactly two degree-1 endpoints, every other member at
 * degree 2, and the bond count exactly one less than the member
 * count): with findChainBonds's maxDegree = 2 every molecule is
 * guaranteed to be a path or a single cycle (see findChainBonds's own
 * doc comment), and a cycle has no natural start or end, so it returns
 * null there rather than picking an arbitrary one. Also null for any
 * shape findChainBonds couldn't itself produce (a branch, or isolated
 * members with no bonds among them at all) -- this is meant to be used
 * on findChainBonds's own output, not arbitrary bond sets, and says so
 * plainly rather than silently returning a meaningless order for them.
 *
 * The starting endpoint is chosen deterministically (the smaller-id
 * endpoint), matching the rest of this module's "smaller id first"
 * convention, so the same molecule always sequences the same way.
 */
export function sequenceStrand(
  members: readonly number[],
  bonds: readonly Bond[],
): number[] | null {
  const memberSet = new Set(members);
  const neighbors = new Map<number, number[]>();
  for (const m of members) neighbors.set(m, []);
  for (const bond of bonds) {
    if (!memberSet.has(bond.a) || !memberSet.has(bond.b)) continue;
    neighbors.get(bond.a)!.push(bond.b);
    neighbors.get(bond.b)!.push(bond.a);
  }
  const endpoints = members.filter((m) => (neighbors.get(m)?.length ?? 0) === 1);
  const relevantBondCount = [...neighbors.values()].reduce((sum, ns) => sum + ns.length, 0) / 2;
  if (endpoints.length !== 2 || relevantBondCount !== members.length - 1) return null;

  const start = Math.min(...endpoints);
  const sequence: number[] = [start];
  const visited = new Set<number>([start]);
  let current = start;
  while (sequence.length < members.length) {
    const next = (neighbors.get(current) ?? []).find((n) => !visited.has(n));
    if (next === undefined) return null; // disconnected or malformed; shouldn't happen for a real path
    sequence.push(next);
    visited.add(next);
    current = next;
  }
  return sequence;
}

export interface TemplateMatch {
  /** Index into the strand's sequence this match is for. */
  readonly position: number;
  readonly templateParticleId: number;
  /** The free (not part of any molecule in the given bonds) particle
   * physically bound to the template particle at this position. */
  readonly matchedParticleId: number;
}

/**
 * The structural core of templated replication, built directly on top
 * of the same physics as findBonds/findChainBonds -- nothing new is
 * invented about what "bound" or "complementary" means. Given an
 * ordered strand (from sequenceStrand) and the bond set it came from
 * (used only to work out which particles are "free," i.e. not already
 * part of ANY molecule), this finds, for each position along the
 * strand, the best free particle of the complementary kind that is
 * genuinely physically bound to it (the identical specificBondEnergy
 * < 0 criterion findBonds itself uses, not a new or looser one).
 *
 * Intended usage, after the backbone/base-pairing split:
 * `bonds` here should be a BACKBONE bond set (findBackboneBonds), not
 * the kind-gated findBonds/findChainBonds set. The whole point of that
 * split is that "occupied" should mean "already incorporated into a
 * strand's backbone," not "already base-paired to something" -- a
 * particle can be base-paired (what this function detects) while still
 * being free of backbone, and that is exactly the state a real
 * replication mechanism would need to find and act on. Passing a
 * kind-gated bond set here instead still works (nothing enforces which
 * bond set is passed), but conflates the two again, which was the
 * precise problem findBackboneBonds's doc comment names.
 *
 * This does NOT yet perform replication -- it does not create bonds,
 * spawn a new strand, or separate anything. It only answers "how much
 * of this template is currently matched by nearby free monomers,"
 * which is the measurable precondition any actual replication
 * mechanism would need. Treat the ratio `matches.length / strand.length`
 * as how "complete" a potential copy currently is.
 *
 * A free particle can match at most one position (a real monomer
 * can't be simultaneously bound in two places), and a position gets at
 * most one match (its single strongest candidate) -- resolved by the
 * same greedy, strength-ranked-first approach findChainBonds already
 * uses, for the same reason: simple and deterministic, not a claim of
 * global optimality. A particle with no `kind` can't be templated
 * (there is no COMPLEMENT for it) and is simply skipped.
 */
export function findTemplateMatches(
  simulation: Simulation,
  strand: readonly number[],
  bonds: readonly Bond[],
): TemplateMatch[] {
  const byId = new Map(simulation.particles.map((p) => [p.id, p]));
  const occupied = new Set<number>();
  for (const bond of bonds) {
    occupied.add(bond.a);
    occupied.add(bond.b);
  }
  const free = simulation.particles.filter((p) => !occupied.has(p.id));

  interface Candidate {
    position: number;
    templateParticle: Particle;
    freeParticle: Particle;
    strength: number;
  }
  const candidates: Candidate[] = [];
  for (let position = 0; position < strand.length; position++) {
    const templateParticle = byId.get(strand[position]!)!;
    if (templateParticle.kind === undefined) continue;
    const neededKind = COMPLEMENT[templateParticle.kind];
    for (const freeParticle of free) {
      if (freeParticle.kind !== neededKind) continue;
      if (freeParticle.charge * templateParticle.charge >= 0) continue;
      const energy = specificBondEnergy(templateParticle, freeParticle);
      if (energy < 0) {
        candidates.push({ position, templateParticle, freeParticle, strength: -energy });
      }
    }
  }
  candidates.sort((x, y) => y.strength - x.strength); // most bound first

  const assignedPosition = new Set<number>();
  const assignedParticle = new Set<number>();
  const matches: TemplateMatch[] = [];
  for (const c of candidates) {
    if (assignedPosition.has(c.position) || assignedParticle.has(c.freeParticle.id)) continue;
    assignedPosition.add(c.position);
    assignedParticle.add(c.freeParticle.id);
    matches.push({
      position: c.position,
      templateParticleId: c.templateParticle.id,
      matchedParticleId: c.freeParticle.id,
    });
  }
  return matches.sort((x, y) => x.position - y.position);
}
