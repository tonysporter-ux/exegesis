/**
 * Chemical bodies — wires cosmos/index.ts's real N-body gravity
 * together with ias/index.ts's real Gray-Scott chemistry: each planet
 * carries its own fully-formed chemistry (not a placeholder, a real
 * generateOriginField result), and when two bodies physically collide
 * (per the user's explicit choice: a TRUE merge, not bombardment --
 * mass adds, momentum is conserved, position is the mass-weighted
 * center), their two chemistries are ALSO merged -- mass-weighted
 * blended, then genuinely re-simulated forward via mergeOriginFields,
 * never just averaged and left static. This is the concrete mechanism
 * behind the user's own stated design: "planets with different
 * chemistries rotating around a sun and colliding, merging at times...
 * to provide dynamic chemistry."
 *
 * Deliberately a separate module from cosmos/index.ts itself: that
 * module's own doc comment explicitly says it does NOT read or write
 * IAS channels, by design, so collision chemistry does not belong
 * inside it. This module is the "later wiring stage" that module's
 * comment already anticipated, the same way biology/drives.ts is the
 * later wiring stage for insolation -- not a retraction of that
 * boundary, an addition on top of it.
 *
 * What this does NOT do, stated plainly rather than silently assumed:
 * - It does not model impact physics beyond mass/momentum/position
 *   conservation (no fragmentation, no partial mass loss, no realistic
 *   impact energy -> heat conversion). A "true merge" here means
 *   exactly what the user chose: the two bodies become one.
 * - Collision detection uses a radius derived from mass via a fixed,
 *   stated, invented scaling constant (volume-for-constant-density:
 *   radius = radiusScale * mass^(1/3)), not a real material density
 *   model -- there is no density concept anywhere else in this
 *   project to derive it from instead.
 * - How long to re-simulate a merge's blended chemistry before reading
 *   it off is a real, unresolved open question (see
 *   mergeOriginFields's own `steps` doc comment) -- the caller must
 *   choose a value; this module does not invent a default.
 */
import {
  stepOrbits,
  type CelestialBody,
  type OrbitStepOptions,
} from "./index";
import {
  mergeOriginFields,
  type MergeableField,
  type MergeOriginFieldsOptions,
} from "@ias/index";

export interface ChemicalBody extends CelestialBody {
  readonly chemistry: MergeableField;
}

/** radius = radiusScale * mass^(1/3) -- an invented, stated convention
 * (constant-density volume scaling), not a derived physical constant.
 * Default chosen so that the three-planet test system this feature was
 * developed against (masses 40/220/95, orbital distances 30/70/140)
 * produces contact only on a genuinely close approach, not on every
 * ordinary orbital pass -- swept informally, not exhaustively tuned. */
export const DEFAULT_RADIUS_SCALE = 0.6;

export function bodyRadius(mass: number, radiusScale: number = DEFAULT_RADIUS_SCALE): number {
  return radiusScale * Math.cbrt(mass);
}

export interface MergeChemicalBodiesOptions {
  readonly resolution: number;
  /** Passed straight through to mergeOriginFields -- see that option's
   * own doc comment for why this has no default. */
  readonly chemistryMergeSteps: number;
  readonly mutualCoupling?: boolean;
  readonly interferenceKind?: MergeOriginFieldsOptions["interferenceKind"];
}

/** Combines two bodies into one: mass adds, velocity and position are
 * mass-weighted (momentum- and center-of-mass-conserving), and the two
 * chemistries are merged via mergeOriginFields using the same mass
 * weights. The merged body keeps the heavier parent's id (ties broken
 * toward the first argument) -- an arbitrary, stated choice, since
 * nothing about id assignment is physically meaningful here. */
export function mergeChemicalBodies(a: ChemicalBody, b: ChemicalBody, options: MergeChemicalBodiesOptions): ChemicalBody {
  const totalMass = a.mass + b.mass;
  const wa = a.mass / totalMass;
  const wb = b.mass / totalMass;
  const mergedChemistry = mergeOriginFields({
    resolution: options.resolution,
    a: a.chemistry,
    b: b.chemistry,
    ...(options.mutualCoupling !== undefined ? { mutualCoupling: options.mutualCoupling } : {}),
    ...(options.interferenceKind !== undefined ? { interferenceKind: options.interferenceKind } : {}),
    steps: options.chemistryMergeSteps,
  });
  return {
    id: a.mass >= b.mass ? a.id : b.id,
    mass: totalMass,
    x: a.x * wa + b.x * wb,
    y: a.y * wa + b.y * wb,
    vx: a.vx * wa + b.vx * wb,
    vy: a.vy * wa + b.vy * wb,
    chemistry: { channels: mergedChemistry.channels, paramsA: mergedChemistry.mergedParams.paramsA, paramsB: mergedChemistry.mergedParams.paramsB, mass: totalMass },
  };
}

/**
 * One real tick: advances orbital physics (stepOrbits, unchanged, pure
 * gravity -- chemistry is never consulted by it and never influences
 * it), then checks every remaining pair for contact (distance below
 * the sum of their derived radii) and merges any that are touching,
 * repeating until no pair is left in contact (each merge can only
 * shrink the body count, so this always terminates). Multiple
 * simultaneous contacts in one tick are resolved by repeatedly merging
 * the lowest-id colliding pair first -- an arbitrary but deterministic
 * tie-break, not a physically-motivated simultaneity resolution (real
 * three-body-simultaneous collisions are physically ambiguous to begin
 * with; this project does not attempt to model that ambiguity away).
 *
 * `onMerge`, if given, is called once per actual pairwise merge (in
 * the order they happen, chain-merges included) with the two bodies
 * just before that merge and the combined body just after -- so a
 * caller (the interactive lab, in particular) can log or render real
 * merge events honestly, rather than trying to reconstruct who merged
 * with whom after the fact from only the before/after body lists,
 * which is genuinely ambiguous once more than one merge happens in a
 * single tick.
 */
export interface MergeEvent {
  readonly a: ChemicalBody;
  readonly b: ChemicalBody;
  readonly combined: ChemicalBody;
}

export interface ContactPair {
  readonly aId: number;
  readonly bId: number;
  readonly normal: readonly [number, number];
  readonly point: readonly [number, number];
  readonly relativeVelocity: readonly [number, number];
  readonly contactState: "swept first contact" | "already overlapping; prior contact unresolved";
}

export interface ContactStep {
  readonly bodies: readonly ChemicalBody[];
  readonly fraction: number;
  readonly contactFraction: number;
  readonly contacts: readonly ContactPair[];
}

function pairKey(aId: number, bId: number): string {
  return `${Math.min(aId, bId)}:${Math.max(aId, bId)}`;
}

/**
 * Advances one orbital step, stopping just before the earliest contact on
 * the straight chord between its start and end states. This is a bounded
 * swept-contact approximation, not a continuous N-body collision solver.
 */
export function stepChemicalSystemToContact(
  bodies: readonly ChemicalBody[],
  orbitOptions: OrbitStepOptions,
  radiusScale: number = DEFAULT_RADIUS_SCALE,
  ignoredPairs: ReadonlySet<string> = new Set(),
): ContactStep {
  const stepped = stepOrbits(bodies, orbitOptions);
  const byId = new Map(stepped.map((body) => [body.id, body]));
  const candidates: Array<{ pair: ContactPair; fraction: number; safeOffset: number }> = [];
  const activeIgnored = new Set(ignoredPairs);

  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i]!;
    const steppedA = byId.get(a.id)!;
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j]!;
      const steppedB = byId.get(b.id)!;
      const key = pairKey(a.id, b.id);
      const radius = bodyRadius(a.mass, radiusScale) + bodyRadius(b.mass, radiusScale);
      const separationTolerance = Math.max(1e-6, radius * 1e-6);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const startDistance = Math.hypot(dx, dy);
      if (activeIgnored.has(key)) {
        if (startDistance <= radius + separationTolerance) continue;
        activeIgnored.delete(key);
      }

      const endDx = steppedB.x - steppedA.x;
      const endDy = steppedB.y - steppedA.y;
      const deltaX = endDx - dx;
      const deltaY = endDy - dy;
      const quadratic = deltaX * deltaX + deltaY * deltaY;
      const linear = 2 * (dx * deltaX + dy * deltaY);
      const constant = dx * dx + dy * dy - radius * radius;
      let fraction: number | null = null;
      if (startDistance < radius - separationTolerance) {
        fraction = 0;
      } else if (startDistance <= radius + separationTolerance) {
        if (dx * deltaX + dy * deltaY <= 0) fraction = 0;
      } else if (quadratic > 0) {
        const discriminant = linear * linear - 4 * quadratic * constant;
        if (discriminant >= 0) {
          const root = (-linear - Math.sqrt(discriminant)) / (2 * quadratic);
          if (root >= 0 && root <= 1) fraction = root;
        }
      }
      if (fraction === null) continue;

      const contactX = dx + deltaX * fraction;
      const contactY = dy + deltaY * fraction;
      const distance = Math.hypot(contactX, contactY) || 1;
      const aX = a.x + (steppedA.x - a.x) * fraction;
      const aY = a.y + (steppedA.y - a.y) * fraction;
      const bX = b.x + (steppedB.x - b.x) * fraction;
      const bY = b.y + (steppedB.y - b.y) * fraction;
      candidates.push({
        fraction,
        safeOffset: Math.max(1e-12, separationTolerance * 0.5 / (Math.hypot(deltaX, deltaY) || 1)),
        pair: {
          aId: a.id,
          bId: b.id,
          normal: [contactX / distance, contactY / distance],
          point: [
            (aX + bX) / 2 + contactX / distance * (bodyRadius(a.mass, radiusScale) - bodyRadius(b.mass, radiusScale)) / 2,
            (aY + bY) / 2 + contactY / distance * (bodyRadius(a.mass, radiusScale) - bodyRadius(b.mass, radiusScale)) / 2,
          ],
          relativeVelocity: [steppedB.vx - steppedA.vx, steppedB.vy - steppedA.vy],
          contactState: startDistance < radius - separationTolerance
            ? "already overlapping; prior contact unresolved"
            : "swept first contact",
        },
      });
    }
  }

  if (candidates.length === 0) return { bodies: stepped.map((body) => ({ ...body, chemistry: bodies.find((source) => source.id === body.id)!.chemistry })), fraction: 1, contactFraction: 1, contacts: [] };
  const firstContact = Math.min(...candidates.map((candidate) => candidate.fraction));
  const simultaneousCandidates = candidates
    .filter((candidate) => Math.abs(candidate.fraction - firstContact) <= 1e-8);
  const simultaneous = simultaneousCandidates
    .map((candidate) => candidate.pair)
    .sort((a, b) => a.aId - b.aId || a.bId - b.bId);
  const safeFraction = Math.max(0, firstContact - Math.max(...simultaneousCandidates.map((candidate) => candidate.safeOffset)));
  const contactBodies = bodies.map((body) => {
    const end = byId.get(body.id)!;
    return {
      ...body,
      x: body.x + (end.x - body.x) * safeFraction,
      y: body.y + (end.y - body.y) * safeFraction,
      vx: body.vx + (end.vx - body.vx) * safeFraction,
      vy: body.vy + (end.vy - body.vy) * safeFraction,
    };
  });
  return { bodies: contactBodies, fraction: safeFraction, contactFraction: firstContact, contacts: simultaneous };
}

export function stepChemicalSystem(
  bodies: readonly ChemicalBody[],
  orbitOptions: OrbitStepOptions,
  mergeOptions: MergeChemicalBodiesOptions & { readonly radiusScale?: number },
  onMerge?: (event: MergeEvent) => void,
): readonly ChemicalBody[] {
  const chemistryById = new Map(bodies.map((b) => [b.id, b.chemistry]));
  const stepped = stepOrbits(bodies, orbitOptions);
  let current: ChemicalBody[] = stepped.map((b) => ({ ...b, chemistry: chemistryById.get(b.id)! }));

  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < current.length; i++) {
      for (let j = i + 1; j < current.length; j++) {
        const bodyI = current[i]!;
        const bodyJ = current[j]!;
        const distance = Math.hypot(bodyI.x - bodyJ.x, bodyI.y - bodyJ.y);
        const contactDistance = bodyRadius(bodyI.mass, mergeOptions.radiusScale) + bodyRadius(bodyJ.mass, mergeOptions.radiusScale);
        if (distance < contactDistance) {
          const combined = mergeChemicalBodies(bodyI, bodyJ, mergeOptions);
          onMerge?.({ a: bodyI, b: bodyJ, combined });
          current = [...current.slice(0, i), combined, ...current.slice(i + 1, j), ...current.slice(j + 1)];
          merged = true;
          break outer;
        }
      }
    }
  }
  return current;
}
