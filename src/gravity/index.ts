import { createRng, type Seed } from "../core/rng";

export type Mode = "gravity" | "contact";
export interface Vector { x: number; y: number }
export interface Body {
  id: number;
  mass: number;
  radius: number;
  position: Vector;
  velocity: Vector;
}
export interface Simulation {
  bodies: Body[];
  mode: Mode;
  time: number;
  initialEnergy: number;
}

export const TIME_STEP = 0.01;
export const SOFTENING = 0.08;
const CONTACT_FREQUENCY_SQUARED = 100;

function interactions(bodies: readonly Body[], mode: Mode) {
  const acceleration = bodies.map(() => ({ x: 0, y: 0 }));
  let potential = 0;
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i]!;
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j]!;
      const dx = b.position.x - a.position.x;
      const dy = b.position.y - a.position.y;
      const r = Math.hypot(dx, dy);
      const softened = Math.hypot(r, SOFTENING);
      const product = a.mass * b.mass;
      potential -= product / softened;
      let factor = product / (softened * softened * softened);
      const overlap = a.radius + b.radius - r;
      if (mode === "contact" && overlap > 0) {
        const stiffness = CONTACT_FREQUENCY_SQUARED * product / (a.mass + b.mass);
        potential += 0.5 * stiffness * overlap * overlap;
        if (r > 0) factor -= stiffness * overlap / r;
      }
      const fx = factor * dx;
      const fy = factor * dy;
      acceleration[i]!.x += fx / a.mass;
      acceleration[i]!.y += fy / a.mass;
      acceleration[j]!.x -= fx / b.mass;
      acceleration[j]!.y -= fy / b.mass;
    }
  }
  return { acceleration, potential };
}

export function createSimulation(seed: Seed, mode: Mode, count = 80): Simulation {
  if (!Number.isInteger(count) || count < 1 || count > 150) {
    throw new RangeError("count must be an integer from 1 to 150");
  }
  const rng = createRng(seed).child("gravitational-well");
  const bodies: Body[] = [{
    id: 0, mass: 10, radius: 0.2,
    position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 },
  }];
  for (let i = 0; i < count; i++) {
    const angle = 2 * Math.PI * rng.next();
    const radius = Math.sqrt(4 + 21 * rng.next());
    const speed = Math.sqrt(10 * radius * radius / Math.pow(radius * radius + SOFTENING ** 2, 1.5));
    bodies.push({
      id: i + 1, mass: 0.1 / count, radius: 0.055,
      position: { x: radius * Math.cos(angle), y: radius * Math.sin(angle) },
      velocity: { x: -speed * Math.sin(angle), y: speed * Math.cos(angle) },
    });
  }
  // Place the complete system in its center-of-mass rest frame.
  const totalMass = bodies.reduce((sum, body) => sum + body.mass, 0);
  const center = { x: 0, y: 0 };
  const velocity = { x: 0, y: 0 };
  for (const body of bodies) {
    center.x += body.mass * body.position.x / totalMass;
    center.y += body.mass * body.position.y / totalMass;
    velocity.x += body.mass * body.velocity.x / totalMass;
    velocity.y += body.mass * body.velocity.y / totalMass;
  }
  for (const body of bodies) {
    body.position.x -= center.x;
    body.position.y -= center.y;
    body.velocity.x -= velocity.x;
    body.velocity.y -= velocity.y;
  }
  const simulation: Simulation = { bodies, mode, time: 0, initialEnergy: 0 };
  simulation.initialEnergy = diagnostics(simulation).energy;
  return simulation;
}

export function stepSimulation(simulation: Simulation): void {
  const before = interactions(simulation.bodies, simulation.mode).acceleration;
  for (let i = 0; i < simulation.bodies.length; i++) {
    const body = simulation.bodies[i]!;
    for (const axis of ["x", "y"] as const) {
      body.position[axis] += body.velocity[axis] * TIME_STEP + 0.5 * before[i]![axis] * TIME_STEP ** 2;
      body.velocity[axis] += 0.5 * before[i]![axis] * TIME_STEP;
    }
  }
  const after = interactions(simulation.bodies, simulation.mode).acceleration;
  for (let i = 0; i < simulation.bodies.length; i++) {
    for (const axis of ["x", "y"] as const) {
      simulation.bodies[i]!.velocity[axis] += 0.5 * after[i]![axis] * TIME_STEP;
    }
  }
  simulation.time += TIME_STEP;
}

export function diagnostics(simulation: Simulation) {
  let mass = 0;
  let kinetic = 0;
  let angularMomentum = 0;
  const momentum = { x: 0, y: 0 };
  const center = { x: 0, y: 0 };
  const star = simulation.bodies[0]!;
  let bound = 0;
  let orbiting = 0;
  let escaping = 0;
  let finite = Number.isFinite(simulation.time);
  for (const body of simulation.bodies) {
    const { position: p, velocity: v } = body;
    finite &&= [p.x, p.y, v.x, v.y, body.mass].every(Number.isFinite);
    mass += body.mass;
    momentum.x += body.mass * v.x;
    momentum.y += body.mass * v.y;
    center.x += body.mass * p.x;
    center.y += body.mass * p.y;
    kinetic += 0.5 * body.mass * (v.x ** 2 + v.y ** 2);
    angularMomentum += body.mass * (p.x * v.y - p.y * v.x);
    if (body !== star) {
      const x = p.x - star.position.x;
      const y = p.y - star.position.y;
      const vx = v.x - star.velocity.x;
      const vy = v.y - star.velocity.y;
      const speed2 = vx * vx + vy * vy;
      const radial = x * vx + y * vy;
      const specificEnergy = 0.5 * speed2 - (star.mass + body.mass) / Math.hypot(x, y, SOFTENING);
      if (specificEnergy < 0) {
        bound++;
        if (Math.abs(x * vy - y * vx) > 0.1 * Math.hypot(x, y) * Math.sqrt(speed2)) orbiting++;
      } else if (radial > 0) escaping++;
    }
  }
  center.x /= mass;
  center.y /= mass;
  const energy = kinetic + interactions(simulation.bodies, simulation.mode).potential;
  const energyDrift = simulation.initialEnergy === 0 ? energy : (energy - simulation.initialEnergy) / Math.abs(simulation.initialEnergy);
  finite &&= [mass, kinetic, energy, energyDrift, angularMomentum, center.x, center.y, momentum.x, momentum.y].every(Number.isFinite);
  return { mass, kinetic, energy, energyDrift, angularMomentum, momentum, center, bound, orbiting, escaping, finite };
}
