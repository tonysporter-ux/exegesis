/**
 * Continuous-force dynamics -- an opt-in alternative to the discrete
 * rules the rest of this file's siblings use (groupIntoOrganisms's
 * instant "within range = fused" threshold, emergence.ts's
 * crowdingDeathMax integer neighbor-count cutoff). Directly motivated
 * by a real, empirically-confirmed gap: the discrete rules make the
 * same logical comparison regardless of how close to the threshold a
 * glob is, so they cannot be sensitive to a sub-threshold difference
 * in starting conditions. A prototype (not in this file -- a
 * throwaway script, see ARCHITECTURE.md's physics-prototype entry)
 * confirmed directly, on real generated-world data, that replacing
 * those thresholds with continuous pairwise forces produces genuine
 * deterministic chaos once three or more bodies are mutually coupled:
 * a 1e-6 perturbation to one glob's starting position, after 3,000
 * ticks of identical dynamics, left every one of 13 real globs in a
 * different place (max divergence 43.6 cells on a 70-cell field) and
 * changed which glob died and when -- while both runs stayed
 * individually perfectly reproducible. Two-body systems were also
 * directly confirmed NOT to show this (any two-body system under a
 * central force is mathematically integrable, so this module is only
 * useful once 3+ bodies are mutually in range -- see
 * `findEncounterCluster`, meant to let a caller detect that moment).
 *
 * THIS MODULE IS STAGE 1 ONLY: standalone, pure, fully unit-tested,
 * and NOT wired into emergence.ts's tick loop. It touches no existing
 * mechanics and changes no existing test's behavior. Wiring it in as
 * a real hybrid mode (promoting a glob to physics-governed state once
 * it joins a 3+-body cluster, demoting/not-demoting on fragmentation)
 * was done as a separate, deliberate next stage (see ARCHITECTURE.md's
 * "Physics stage 2" entry) and is now wired into emergence.ts. How
 * compatibilityAllele gating interacts with real repulsion
 * (`incompatiblePairs`/`incompatibilityRepulsion` above) was decided
 * as stage 3, documented on those two options themselves and in
 * ARCHITECTURE.md's "Physics stage 3" entry.
 *
 * Every constant below is a hand-picked, continuous physical quantity
 * standing in for the same kind of free parameter crowdingDeathMax
 * already was before ITS empirical derivation (see ARCHITECTURE.md's
 * "Game of Life" entry: 3, 5, 8, 12, 20 swept on a 25-seed subset
 * before 3 was trusted). These have NOT been through that same
 * process yet -- they are the prototype's own ad hoc choices, named
 * honestly as such, not derived from anything in this project's data.
 */

import { PROXIMITY_RADII_MULTIPLIER, toroidalDistance } from "./multicellular";

/** A glob's physical radius, used identically everywhere else in this
 * codebase (multicellular.ts, sexual-reproduction.ts, luca.ts,
 * emergence.ts, morphotype.ts) -- re-derived here rather than
 * imported because none of those modules export it (same duplication
 * that already exists between them; not introduced by this file). */
export function nicheRadius(size: number): number {
  return Math.sqrt(size / Math.PI);
}

/** The mutable per-tick state a glob needs under continuous dynamics
 * that it does not need under the discrete rules: velocity, and an
 * accumulated "stress" standing in for crowdingDeathMax's instantaneous
 * neighbor count. `size` doubles as mass (same convention the
 * prototype used -- bigger globs accelerate less under the same
 * force, which is physically ordinary, not a new assumption). */
export interface PhysicsBody {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly size: number;
  /** Cumulative overlap depth, relaxing slowly each tick rather than
   * resetting -- sustained compression ruptures a body, a single
   * glancing contact does not. */
  readonly stress: number;
}

export interface PhysicsStepOptions {
  readonly resolution: number;
  /** Force per unit overlap depth once two bodies' physical radii
   * actually intersect. Free parameter, not derived -- see module
   * comment. Default matches the prototype's own choice. */
  readonly contactStiffness?: number;
  /** Force pulling two bodies together while they're within
   * `PROXIMITY_RADII_MULTIPLIER` encounter range but not yet
   * overlapping -- replaces groupIntoOrganisms's instant fusion
   * decision with an actual attraction. Free parameter. */
  readonly cohesionStrength?: number;
  /** Fraction of velocity retained per tick (1 = fully conservative,
   * no energy loss). The prototype found damping below ~0.98 collapses
   * the system to a static equilibrium within ~150 ticks -- more
   * predictable than the discrete rules, not less -- so this defaults
   * to fully conservative. Free parameter, flagged exactly because
   * this finding shows the result is highly sensitive to it. */
  readonly damping?: number;
  /** Simulation timestep. Free parameter; smaller is more physically
   * accurate and more expensive. */
  readonly dt?: number;
  /** Fraction of accumulated stress that persists each tick (the rest
   * relaxes away) -- so transient contact doesn't rupture a body but
   * sustained compression does. Free parameter. */
  readonly stressRelaxation?: number;
  /** Cumulative stress at which a body ruptures (is removed). Free
   * parameter -- the direct continuous-quantity analog of
   * crowdingDeathMax's integer cutoff, and just as undemonstrated
   * until it goes through the same kind of empirical sweep. */
  readonly ruptureThreshold?: number;
  /** EXPERIMENTAL, default none (no behavior change): pairs of body
   * ids (keyed with `pairKey`) that `groupIntoOrganisms`'s
   * compatibilityGate (see sexual-reproduction.ts) would refuse to
   * union into one organism. When a pair is flagged here, this module
   * withholds the ordinary cohesion pull it would otherwise apply
   * within encounter range -- this is NOT a free parameter, it's a
   * forced consequence of what the gate already means: cohesion models
   * "these two want to stick together," and the gate already asserts
   * these two do not recognize each other as the same organism, so
   * applying cohesion to them regardless would directly contradict the
   * gate's own semantics while physics is layered on top of it. */
  readonly incompatiblePairs?: ReadonlySet<string>;
  /** EXPERIMENTAL, default 0 (no behavior change). Unlike
   * `incompatiblePairs` suppressing cohesion above, this IS a genuine
   * free, undemonstrated parameter: additional repulsion applied, on
   * top of ordinary overlap repulsion, when a flagged incompatible pair
   * is actually overlapping -- modeling active allorecognition
   * rejection rather than mere absence of attraction. Left at 0
   * because nothing in this project's data yet justifies a nonzero
   * value; the ordinary overlap repulsion (contactStiffness) already
   * keeps any two overlapping bodies apart regardless of
   * compatibility, so this is purely an extra push beyond that, not a
   * replacement for it. */
  readonly incompatibilityRepulsion?: number;
}

/** Canonical, order-independent key for an unordered pair of body ids,
 * so a caller building `incompatiblePairs` and this module's own
 * lookups always agree on the same string for the same pair regardless
 * of which id is passed first. */
export function pairKey(idA: number, idB: number): string {
  return idA < idB ? `${idA}:${idB}` : `${idB}:${idA}`;
}

const DEFAULTS = {
  contactStiffness: 0.25,
  cohesionStrength: 0.01,
  damping: 1.0,
  dt: 1,
  stressRelaxation: 0.98,
  ruptureThreshold: 40,
} as const;

function wrapDelta(a: number, b: number, width: number): number {
  let d = a - b;
  if (d > width / 2) d -= width;
  if (d < -width / 2) d += width;
  return d;
}

export interface PhysicsStepResult {
  readonly bodies: readonly PhysicsBody[];
  /** Ids ruptured (removed) THIS step, in ascending id order --
   * deterministic regardless of iteration order internally. */
  readonly ruptured: readonly number[];
}

/**
 * Advances every body one fixed timestep under pairwise forces:
 * continuous repulsion where physical radii actually overlap,
 * continuous cohesion within encounter range but short of overlap,
 * nothing beyond encounter range. Pure -- returns a new array, never
 * mutates its input -- and fully deterministic: force accumulation
 * iterates pairs in a fixed (ascending id) order and uses no RNG, so
 * the same input always produces the same output on the same
 * platform.
 */
export function stepPhysics(bodies: readonly PhysicsBody[], options: PhysicsStepOptions): PhysicsStepResult {
  const { resolution } = options;
  const contactStiffness = options.contactStiffness ?? DEFAULTS.contactStiffness;
  const cohesionStrength = options.cohesionStrength ?? DEFAULTS.cohesionStrength;
  const damping = options.damping ?? DEFAULTS.damping;
  const dt = options.dt ?? DEFAULTS.dt;
  const stressRelaxation = options.stressRelaxation ?? DEFAULTS.stressRelaxation;
  const ruptureThreshold = options.ruptureThreshold ?? DEFAULTS.ruptureThreshold;

  const sorted = [...bodies].sort((a, b) => a.id - b.id);
  const n = sorted.length;
  const fx = new Array<number>(n).fill(0);
  const fy = new Array<number>(n).fill(0);
  const stressDelta = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = sorted[i]!;
      const b = sorted[j]!;
      const dist = toroidalDistance(a.x, a.y, b.x, b.y, resolution);
      if (dist < 1e-9) continue; // coincident bodies exert no well-defined direction; treated as not interacting rather than dividing by zero
      const ra = nicheRadius(a.size);
      const rb = nicheRadius(b.size);
      const dx = wrapDelta(a.x, b.x, resolution) / dist;
      const dy = wrapDelta(a.y, b.y, resolution) / dist;
      const contactDist = ra + rb;
      const encounterDist = contactDist * PROXIMITY_RADII_MULTIPLIER;
      const incompatible = options.incompatiblePairs?.has(pairKey(a.id, b.id)) ?? false;
      if (dist < contactDist) {
        const overlap = contactDist - dist;
        const extra = incompatible ? (options.incompatibilityRepulsion ?? 0) * overlap : 0;
        const f = contactStiffness * overlap + extra;
        fx[i]! += dx * f;
        fy[i]! += dy * f;
        fx[j]! -= dx * f;
        fy[j]! -= dy * f;
        stressDelta[i]! += overlap;
        stressDelta[j]! += overlap;
      } else if (dist < encounterDist && !incompatible) {
        fx[i]! -= dx * cohesionStrength;
        fy[i]! -= dy * cohesionStrength;
        fx[j]! += dx * cohesionStrength;
        fy[j]! += dy * cohesionStrength;
      }
    }
  }

  const next: PhysicsBody[] = [];
  const ruptured: number[] = [];
  for (let i = 0; i < n; i++) {
    const b = sorted[i]!;
    const vx = (b.vx + (fx[i]! / b.size) * dt) * damping;
    const vy = (b.vy + (fy[i]! / b.size) * dt) * damping;
    const x = (b.x + vx * dt + resolution) % resolution;
    const y = (b.y + vy * dt + resolution) % resolution;
    const stress = b.stress * stressRelaxation + stressDelta[i]!;
    if (stress > ruptureThreshold) {
      ruptured.push(b.id);
      continue;
    }
    next.push({ id: b.id, x, y, vx, vy, size: b.size, stress });
  }
  ruptured.sort((a, b) => a - b);
  return { bodies: next, ruptured };
}

/**
 * Finds a connected component (under the exact same encounter-range
 * definition groupIntoOrganisms already uses) of at least `minSize`
 * bodies, if one exists. This is the detector a future hybrid mode
 * would use to decide when to hand a cluster off to stepPhysics --
 * directly motivated by the confirmed fact that only clusters of 3+
 * mutually-coupled bodies can show real sensitivity to initial
 * conditions (any 2-body system under a central force is
 * mathematically integrable, confirmed directly in the prototype).
 * Returns the ids of one such component (not necessarily the largest),
 * or null if none exists. Deterministic: bodies are processed in
 * ascending id order.
 */
/**
 * Finds three bodies that are MUTUALLY adjacent (every pair of the
 * three within encounter range of each other) -- the actual property
 * the chaos finding depends on, which `findEncounterCluster`
 * deliberately does NOT check (a connected chain A-B-C where A and C
 * never touch satisfies `findEncounterCluster(..., 3)` but is not this
 * -- two of its three pairwise interactions are simply absent, so it
 * can't produce real three-body coupling). Returns the three ids in
 * ascending order, or null if no such triple exists. Deterministic:
 * bodies are processed in ascending id order, and the first qualifying
 * triple found (not necessarily unique) is returned.
 */
export function findMutualTriangle(bodies: readonly PhysicsBody[], resolution: number): readonly [number, number, number] | null {
  const sorted = [...bodies].sort((a, b) => a.id - b.id);
  const n = sorted.length;
  const adjacent = (i: number, j: number) => {
    const a = sorted[i]!;
    const b = sorted[j]!;
    const dist = toroidalDistance(a.x, a.y, b.x, b.y, resolution);
    const encounterDist = (nicheRadius(a.size) + nicheRadius(b.size)) * PROXIMITY_RADII_MULTIPLIER;
    return dist < encounterDist;
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!adjacent(i, j)) continue;
      for (let k = j + 1; k < n; k++) {
        if (adjacent(i, k) && adjacent(j, k)) {
          return [sorted[i]!.id, sorted[j]!.id, sorted[k]!.id];
        }
      }
    }
  }
  return null;
}

/**
 * Returns every body that is in the same encounter-range-connected
 * component as any body whose id is in `seedIds`, including the seeds
 * themselves -- used to grow a physics-governed cluster to stay
 * "closed" under physical adjacency. Why that closure matters: if a
 * promoted (physics-governed) body sits in encounter range of a
 * not-yet-promoted one, the not-yet-promoted body must ALSO be
 * promoted, or the simulation becomes physically incoherent -- the
 * promoted body's forces would be computed as if the nearby mass
 * didn't exist, and the un-promoted body would never feel the
 * promoted one pushing on it either. A caller re-runs this every tick
 * against the current positions, so a cluster's membership can only
 * grow (or stay the same) as bodies actually drift into range of it,
 * never shrink on its own -- removal only happens via rupture.
 * Deterministic: iterates in ascending id order.
 */
export function expandToConnectedComponent(
  bodies: readonly PhysicsBody[],
  resolution: number,
  seedIds: ReadonlySet<number>,
): ReadonlySet<number> {
  const sorted = [...bodies].sort((a, b) => a.id - b.id);
  const n = sorted.length;
  const adjacent = (i: number, j: number) => {
    const a = sorted[i]!;
    const b = sorted[j]!;
    const dist = toroidalDistance(a.x, a.y, b.x, b.y, resolution);
    const encounterDist = (nicheRadius(a.size) + nicheRadius(b.size)) * PROXIMITY_RADII_MULTIPLIER;
    return dist < encounterDist;
  };
  const result = new Set<number>();
  const seen = new Array<boolean>(n).fill(false);
  for (let start = 0; start < n; start++) {
    if (seen[start] || !seedIds.has(sorted[start]!.id)) continue;
    const stack = [start];
    seen[start] = true;
    const component: number[] = [];
    while (stack.length > 0) {
      const u = stack.pop()!;
      component.push(u);
      for (let v = 0; v < n; v++) {
        if (seen[v] || !adjacent(u, v)) continue;
        seen[v] = true;
        stack.push(v);
      }
    }
    for (const idx of component) result.add(sorted[idx]!.id);
  }
  for (const id of seedIds) result.add(id); // a seed with no neighbors at all is still in its own (singleton) component
  return result;
}

export function findEncounterCluster(bodies: readonly PhysicsBody[], resolution: number, minSize: number): readonly number[] | null {
  const sorted = [...bodies].sort((a, b) => a.id - b.id);
  const n = sorted.length;
  if (n < minSize) return null;
  const adjacent = (i: number, j: number) => {
    const a = sorted[i]!;
    const b = sorted[j]!;
    const dist = toroidalDistance(a.x, a.y, b.x, b.y, resolution);
    const encounterDist = (nicheRadius(a.size) + nicheRadius(b.size)) * PROXIMITY_RADII_MULTIPLIER;
    return dist < encounterDist;
  };
  const seen = new Array<boolean>(n).fill(false);
  for (let start = 0; start < n; start++) {
    if (seen[start]) continue;
    const component: number[] = [];
    const stack = [start];
    seen[start] = true;
    while (stack.length > 0) {
      const u = stack.pop()!;
      component.push(u);
      for (let v = 0; v < n; v++) {
        if (seen[v] || !adjacent(u, v)) continue;
        seen[v] = true;
        stack.push(v);
      }
    }
    if (component.length >= minSize) {
      return component.map((idx) => sorted[idx]!.id).sort((a, b) => a - b);
    }
  }
  return null;
}
