import { createRng, type Seed } from "../core/rng";

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface Particle {
  id: number;
  mass: number;
  position: Vector3;
  velocity: Vector3;
}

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
  energy: number;
  energyDrift: number;
}

export const TIME_STEP = 0.01;
const GRAVITY = 1;
const SOFTENING = 0.15;
const CONTACT_DISTANCE = 0.25;
const CONTACT_STIFFNESS = 4;

function vector(): Vector3 {
  return { x: 0, y: 0, z: 0 };
}

/** Force and potential are evaluated pairwise using the same softened law. */
function interactions(particles: readonly Particle[]): {
  accelerations: Vector3[];
  gravitational: number;
  contact: number;
} {
  const accelerations = particles.map(() => vector());
  let gravitational = 0;
  let contact = 0;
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
      gravitational -= GRAVITY * massProduct / softened;
      let factor = GRAVITY * massProduct / (softened * softened * softened);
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
  return { accelerations, gravitational, contact };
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
  const { gravitational, contact } = interactions(simulation.particles);
  const energy = kinetic + gravitational + contact;
  return {
    mass, momentum, kinetic, gravitational, contact, energy,
    energyDrift: simulation.initialEnergy === 0 ? energy - simulation.initialEnergy
      : (energy - simulation.initialEnergy) / Math.abs(simulation.initialEnergy),
  };
}
