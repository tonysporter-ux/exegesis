import { createRng } from "../core/rng";

/** Dimensionless laboratory, not a calibrated astrophysics solver. */
export interface Particle {
  readonly id: number;
  readonly cloud: 0 | 1;
  mass: number;
  radius: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
}

export interface Lab {
  readonly seed: number;
  readonly particles: Particle[];
  tick: number;
  time: number;
}

export const PHYSICS = {
  gravity: 0.14,
  softening: 0.24,
  contactStiffness: 2.5,
  dt: 0.0125,
} as const;

/** A reproducible initial condition, not a statistical outcome generator. */
export function createLab(seed = 12345, count = 160): Lab {
  if (!Number.isSafeInteger(seed) || !Number.isInteger(count) || count < 2 || count > 400 || count % 2 !== 0) {
    throw new RangeError("Seed must be an integer; particle count an even integer between 2 and 400");
  }
  const rng = createRng(seed);
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const cloud: 0 | 1 = i < count / 2 ? 0 : 1;
    const side = cloud === 0 ? -1 : 1;
    // Sample a nonuniform, warped 3D cloud. The RNG is not used again after creation.
    const azimuth = rng.next() * Math.PI * 2;
    const elevation = Math.acos(2 * rng.next() - 1);
    const r = 2.1 * Math.cbrt(rng.next());
    const sx = Math.sin(elevation) * Math.cos(azimuth);
    const sy = Math.sin(elevation) * Math.sin(azimuth);
    const sz = Math.cos(elevation);
    const warp = 1 + 0.22 * Math.sin(3 * azimuth + 2 * elevation + cloud);
    particles.push({
      id: i, cloud, mass: 1 / count, radius: 0.095,
      x: side * 3.9 + r * sx * warp,
      y: r * sy * (0.77 + 0.18 * Math.cos(azimuth * 4)),
      z: r * sz * 0.72,
      vx: -side * 0.13, vy: side * 0.045, vz: 0,
    });
  }
  return { seed, particles, tick: 0, time: 0 };
}

interface Acceleration { x: number; y: number; z: number }
interface Forces { acceleration: Acceleration[]; potential: number }

/** Pair forces are equal and opposite, conserving total linear momentum to roundoff. */
function forces(particles: readonly Particle[]): Forces {
  const acceleration: Acceleration[] = particles.map(() => ({ x: 0, y: 0, z: 0 }));
  let potential = 0;
  const epsilon2 = PHYSICS.softening ** 2;
  for (let i = 0; i < particles.length; i++) {
    const a = particles[i]!;
    const fa = acceleration[i]!;
    for (let j = i + 1; j < particles.length; j++) {
      const b = particles[j]!;
      const fb = acceleration[j]!;
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const distance2 = dx * dx + dy * dy + dz * dz;
      const softDistance = Math.sqrt(distance2 + epsilon2);
      const distance = Math.sqrt(distance2);
      let forcePerMassProduct = PHYSICS.gravity / (softDistance ** 3);
      potential -= PHYSICS.gravity * a.mass * b.mass / softDistance;
      const overlap = a.radius + b.radius - distance;
      if (overlap > 0 && distance > 1e-12) {
        const repulsion = PHYSICS.contactStiffness * overlap;
        forcePerMassProduct -= repulsion / (distance * a.mass * b.mass);
        potential += 0.5 * PHYSICS.contactStiffness * overlap * overlap;
      }
      const fx = forcePerMassProduct * dx;
      const fy = forcePerMassProduct * dy;
      const fz = forcePerMassProduct * dz;
      fa.x += b.mass * fx; fa.y += b.mass * fy; fa.z += b.mass * fz;
      fb.x -= a.mass * fx; fb.y -= a.mass * fy; fb.z -= a.mass * fz;
    }
  }
  return { acceleration, potential };
}

/** Fixed timestep velocity-Verlet integrator. No RNG, rolls or spawned outcomes. */
export function stepLab(lab: Lab, steps = 1): void {
  if (!Number.isInteger(steps) || steps < 0 || steps > 1000) throw new RangeError("Invalid step count");
  const dt = PHYSICS.dt;
  for (let step = 0; step < steps; step++) {
    const oldForces = forces(lab.particles).acceleration;
    for (let i = 0; i < lab.particles.length; i++) {
      const p = lab.particles[i]!;
      const a = oldForces[i]!;
      p.x += p.vx * dt + 0.5 * a.x * dt * dt;
      p.y += p.vy * dt + 0.5 * a.y * dt * dt;
      p.z += p.vz * dt + 0.5 * a.z * dt * dt;
    }
    const newForces = forces(lab.particles).acceleration;
    for (let i = 0; i < lab.particles.length; i++) {
      const p = lab.particles[i]!;
      const a = oldForces[i]!;
      const b = newForces[i]!;
      p.vx += 0.5 * (a.x + b.x) * dt;
      p.vy += 0.5 * (a.y + b.y) * dt;
      p.vz += 0.5 * (a.z + b.z) * dt;
    }
    lab.tick++;
    lab.time += dt;
  }
}

export function diagnostics(lab: Lab) {
  let kinetic = 0, px = 0, py = 0, pz = 0, mass = 0;
  for (const p of lab.particles) {
    kinetic += 0.5 * p.mass * (p.vx ** 2 + p.vy ** 2 + p.vz ** 2);
    px += p.mass * p.vx; py += p.mass * p.vy; pz += p.mass * p.vz;
    mass += p.mass;
  }
  const potential = forces(lab.particles).potential;
  return { mass, kinetic, potential, energy: kinetic + potential, momentum: [px, py, pz] as const };
}
