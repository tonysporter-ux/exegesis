/**
 * Organism drives: not an invented want-list, but a direct read of
 * what each organism already needs to persist and reproduce, computed
 * from the same quantities every earlier rung and reproduction.ts
 * already track -- channel concentrations, stability, size, and real
 * encounter distance. This is the first object in this project with a
 * notion of "which way would this organism move," which nothing
 * before it needed: every earlier rung is a one-shot structural fact
 * about a field, or a single discrete reproduction event. A drive is a
 * bias a persisting organism would feel right now, not a simulation
 * that moves anything -- see "what this does NOT do" at the end.
 *
 * Three components, each grounded in what already explains whether an
 * organism grows, decays, or gets absorbed elsewhere in this project:
 *
 *  1. SUSTENANCE -- an organism's own LECA core system (A or B,
 *     already computed, the same fact classifyMorphotype's b/a-
 *     dominant split is built from) determines which two real channels
 *     (density+energy for A, cohesion+volatility for B --
 *     SYSTEM_A_CHANNELS/SYSTEM_B_CHANNELS, luca.ts) locally sustain it.
 *     This is not a hypothetical need: the IAS-grounded-reproduction
 *     investigation (docs/ARCHITECTURE.md) found directly that a
 *     region's structure can and does collapse to the trivial ambient
 *     state when its own sustaining channel concentration drops too
 *     low. Sustenance is the real local gradient (finite difference,
 *     toroidal) of an organism's own two channels, sampled at each
 *     member niche's own position and summed size-weighted across
 *     members. A "mixed" organism's members can genuinely disagree
 *     (some A-core, some B-core) and are left to actually partially
 *     cancel, rather than special-cased -- an internally conflicted
 *     sustenance need is an honest property of being mixed, not a
 *     modeling gap.
 *     Only computable when real channels are available (a true
 *     OriginField) -- an AugmentedField from feedbackOffspring carries
 *     none (the same documented limitation reproduction.ts's own
 *     module comment flags for synthetic offspring), so this component
 *     is explicitly omitted, never zeroed or estimated, when it isn't.
 *
 *  2. INTEGRITY -- stability (already computed per niche) has no
 *     meaningful spatial gradient to follow: it is a property of a
 *     whole individuated region, not a value defined at every cell, so
 *     this is deliberately not modeled as a direction to move toward.
 *     What IS grounded: an organism with uneven stability across its
 *     own members has a real, computable direction -- toward its own
 *     most stable member, away from its least stable -- and the less
 *     stable the organism is overall, the more that pull dominates its
 *     net drive. Represented as a magnitude multiplier on this one
 *     real direction, not a separate "explore randomly" vector this
 *     project has no RNG-free basis for inventing.
 *
 *  3. SOCIAL -- reuses sexual-reproduction.ts's own real encounter-
 *     distance machinery (ENCOUNTER_RADII_MULTIPLIER) rather than
 *     picking a new threshold: repulsion from any other organism
 *     within real encounter range that is meaningfully larger (the
 *     same size asymmetry reproduction.ts's winner/loser rule already
 *     treats as significant -- avoid being the loser before an
 *     encounter happens, not just after), and attraction toward any
 *     other organism that is a genuine findSexualReproductionCandidates
 *     partner (in range to actually reproduce, not just nearby).
 *
 * What this does NOT do: move anything. This is a pure, stateless
 * function of a field's current real structure -- it answers "which
 * way would this organism's own needs point it right now," not "where
 * does it end up after one more tick." An actual position-updating
 * simulation loop on top of this is a separate, larger decision (does
 * a niche's position in the channel grid get treated as movable at
 * all) that hasn't been made yet.
 */

import type { OriginField, IndividuatedGlob } from "@core/types";
import { SYSTEM_A_CHANNELS, SYSTEM_B_CHANNELS } from "./luca";
import type { LecaCandidateNiche } from "./leca";
import {
  ENCOUNTER_RADII_MULTIPLIER,
  findSexualReproductionCandidates,
  type Organism,
  type ProximityField,
} from "./sexual-reproduction";
import { insolationAt, type InsolationOptions } from "@cosmos/index";

/**
 * Light options for computeDrive's fourth, fully opt-in component --
 * absent by default, same discipline as sustenance being absent for a
 * channel-less field. Reuses cosmos/index.ts's own insolationAt
 * exactly as built there; this module adds NOTHING new about stars or
 * orbits, only a gradient-following consumer of that existing output.
 *
 * Deliberate simplification, stated plainly rather than hidden: this
 * passes a single `distanceToStar` for the whole tick, i.e. a FIXED
 * circular orbit sampled once per call, not a live stepOrbits()
 * integration re-run every biology tick. Biology ticks and orbital
 * ticks are not yet the same clock in this project -- wiring that up
 * for real (so distance actually changes as a planet's orbit
 * progresses) is flagged as a later refinement, not done here.
 */
export type LightOptions = InsolationOptions;

/** Options for computeDrive/computeSocial. Both default to the exact
 * pre-existing behavior every documented survey/test number in
 * ARCHITECTURE.md already used -- see `closenessScaledSocial`'s own
 * doc comment for what it changes and why it's opt-in. */
export interface DriveOptions {
  /** Default off: social's repulsion/attraction magnitude today is
   * `ratio` (relative size) alone -- completely blind to how close the
   * pair actually is, as long as they're inside real encounter range
   * at all. That is the diagnosed mechanical cause (see
   * ARCHITECTURE.md's "Correction" and "liveField"/"massInertia"
   * entries) of why every attempted delay (massInertia, liveField)
   * only postpones collapse rather than preventing it: a fleeing
   * smaller organism gets the same flat push whether it just entered
   * range or is already almost caught.
   * When true, magnitude is additionally scaled by `closeness =
   * contactSpan / candidate.distance`, where `contactSpan` is built
   * from the SAME ENCOUNTER_RADII_MULTIPLIER threshold that already
   * gates candidacy (not an invented new distance scale), and
   * `candidate.distance` is the real measured closest-niche-pair
   * distance findSexualReproductionCandidates already computed for
   * this exact pair. closeness is ~1 at first candidacy (matching
   * today's baseline force there) and grows above 1 as the pair
   * actually closes in -- unbounded as distance approaches 0, same
   * character as social's existing unbounded size-ratio scaling
   * (already confirmed harmless in practice; re-confirmed for this
   * term in emergence.test.ts before being added here). */
  readonly closenessScaledSocial?: boolean;
  /** Default off: candidacy (which other organisms social reacts to at
   * all) is the exact same per-member-niche-pair check
   * findSexualReproductionCandidates always used. When true, passes
   * `aggregateReach: true` through to it instead -- see that option's
   * own doc comment in sexual-reproduction.ts. The second structural
   * fix attempt, independent of `closenessScaledSocial` (either or
   * both can be on). */
  readonly aggregateReach?: boolean;
  /** Default off (undefined): the light component is entirely absent,
   * zero behavior change, same as before this trait/mechanism existed.
   * When set, computeDrive adds a fourth component that only members
   * with a defined `lightMetabolism` (leca.ts) contribute to -- a
   * member with no value contributes exactly nothing, not zero-as-
   * fallback, so a world where no organism has the trait produces an
   * identically-absent light component, not a present-but-zero one. */
  readonly light?: LightOptions;
  /** Default off (undefined, equivalent to 1x -- today's unchanged
   * behavior). When set, scales the organism's FINAL net dx/dy (every
   * component combined, not just sustenance) by this factor --
   * metabolism.ts's own `hungerMultiplier` is the real, grounded source
   * for this: an organism running low on its own real energy reserve
   * acts more urgently across the board, not only toward food,
   * mirroring the real fact that hunger sharpens every other need too.
   * This module adds nothing new about energy or reserves itself; it
   * only accepts the already-computed multiplier as a plain number so
   * drives.ts stays independent of metabolism.ts's own persistence/
   * matching machinery. */
  readonly hungerMultiplier?: number;
}

export interface DriveComponent {
  readonly dx: number;
  readonly dy: number;
  readonly magnitude: number;
}

export interface Drive {
  readonly dx: number;
  readonly dy: number;
  readonly magnitude: number;
  /** `sustenance` is undefined, not zero, when `field` carries no real
   * channels -- see this module's own comment above. */
  readonly components: {
    readonly sustenance?: DriveComponent;
    readonly integrity: DriveComponent;
    readonly social: DriveComponent;
    readonly light?: DriveComponent;
  };
}

function zeroComponent(): DriveComponent {
  return { dx: 0, dy: 0, magnitude: 0 };
}

function toComponent(dx: number, dy: number): DriveComponent {
  return { dx, dy, magnitude: Math.hypot(dx, dy) };
}

/** Signed wrapped delta on one axis -- e.g. x=1 minus x=69 on a 70-wide
 * grid is +2 (short way via wraparound), not -68. toroidalDistance
 * (multicellular.ts) computes the unsigned magnitude of exactly this
 * per axis but doesn't expose the sign/direction, which every drive
 * component here needs, so this is the one shared place that formula
 * lives rather than being re-derived at each call site. */
function toroidalDelta(a: number, b: number, span: number): number {
  const raw = a - b;
  if (raw > span / 2) return raw - span;
  if (raw < -span / 2) return raw + span;
  return raw;
}

/** Toroidal central-difference gradient of one channel at the nearest
 * grid cell to (x, y), ascent direction (points toward increasing
 * concentration). Same finite-difference convention reaction-
 * diffusion.ts's own laplacian uses for toroidal neighbor access. */
function channelGradient(
  channel: Float64Array,
  resolution: number,
  height: number,
  x: number,
  y: number,
): { dx: number; dy: number } {
  const cx = Math.round(x) % resolution;
  const cy = Math.round(y) % height;
  const xm = (cx - 1 + resolution) % resolution;
  const xp = (cx + 1) % resolution;
  const ym = (cy - 1 + height) % height;
  const yp = (cy + 1) % height;
  const at = (gx: number, gy: number): number => channel[gy * resolution + gx] ?? 0;
  return {
    dx: (at(xp, cy) - at(xm, cy)) / 2,
    dy: (at(cx, yp) - at(cx, ym)) / 2,
  };
}

function organismMembers(
  organism: Organism,
  field: Pick<OriginField, "globs">,
  lecaCandidates: readonly LecaCandidateNiche[],
): { glob: IndividuatedGlob; leca: LecaCandidateNiche }[] {
  const globById = new Map(field.globs.map((g) => [g.id, g]));
  const lecaById = new Map(lecaCandidates.map((c) => [c.globId, c]));
  return organism.memberGlobIds.map((id) => {
    const glob = globById.get(id);
    const leca = lecaById.get(id);
    if (!glob || !leca) {
      throw new Error(`computeDrive: glob ${id} is missing its glob or LECA record -- was this organism built from the same field/lecaCandidates pair?`);
    }
    return { glob, leca };
  });
}

/** Size-weighted centroid of an organism's member niches -- same
 * "weighted by size" convention reproduction.ts's own trait-blending
 * already uses. */
function organismCentroid(members: { glob: IndividuatedGlob }[]): { x: number; y: number; totalSize: number } {
  const totalSize = members.reduce((s, m) => s + m.glob.size, 0);
  const x = members.reduce((s, m) => s + m.glob.centroidX * m.glob.size, 0) / totalSize;
  const y = members.reduce((s, m) => s + m.glob.centroidY * m.glob.size, 0) / totalSize;
  return { x, y, totalSize };
}

function computeSustenance(
  members: { glob: IndividuatedGlob; leca: LecaCandidateNiche }[],
  channels: Readonly<Record<string, Float64Array>>,
  resolution: number,
  height: number,
): DriveComponent {
  let dx = 0;
  let dy = 0;
  const totalSize = members.reduce((s, m) => s + m.glob.size, 0);
  if (totalSize === 0) return zeroComponent();
  for (const m of members) {
    const ownChannels = m.leca.coreSystem === "A" ? SYSTEM_A_CHANNELS : SYSTEM_B_CHANNELS;
    let memberDx = 0;
    let memberDy = 0;
    for (const channelName of ownChannels) {
      const channel = channels[channelName];
      if (!channel) continue;
      const g = channelGradient(channel, resolution, height, m.glob.centroidX, m.glob.centroidY);
      memberDx += g.dx;
      memberDy += g.dy;
    }
    const weight = m.glob.size / totalSize;
    dx += memberDx * weight;
    dy += memberDy * weight;
  }
  return toComponent(dx, dy);
}

/** Toroidal central-difference gradient of insolationAt along x only
 * (its own doc comment says y is deliberately ignored -- no axial
 * tilt/latitude modeled -- so a y-gradient would just be manufactured
 * noise, not a real signal). Same finite-difference convention
 * channelGradient uses, reused rather than re-derived: evaluate at the
 * two toroidal neighbor cells and difference them. */
function lightGradient(x: number, resolution: number, light: LightOptions): number {
  const cx = Math.round(x) % resolution;
  const xm = (cx - 1 + resolution) % resolution;
  const xp = (cx + 1) % resolution;
  return (insolationAt(xp, 0, light) - insolationAt(xm, 0, light)) / 2;
}

/**
 * Fourth drive component, fully opt-in (see DriveOptions.light's own
 * doc comment). Only members with a defined `lightMetabolism` (leca.ts)
 * contribute -- a member with no value is skipped entirely, not
 * treated as 0 (0 would itself be a meaningful "has the trait but
 * indifferent to light" value, which is different from "doesn't have
 * the trait at all"). Direction is always along x (insolationAt's own
 * ascent direction); magnitude is each contributing member's own
 * lightMetabolism (so a low-lightMetabolism member barely moves toward
 * light even though it's "sensing" the same real gradient), size-
 * weighted across the contributing subset the same way sustenance
 * weights across all members.
 */
function computeLight(
  members: { glob: IndividuatedGlob; leca: LecaCandidateNiche }[],
  resolution: number,
  light: LightOptions,
): DriveComponent | undefined {
  const contributing = members.filter((m) => m.leca.lightMetabolism !== undefined);
  if (contributing.length === 0) return undefined;
  const totalSize = contributing.reduce((s, m) => s + m.glob.size, 0);
  if (totalSize === 0) return zeroComponent();
  let dx = 0;
  for (const m of contributing) {
    const gradient = lightGradient(m.glob.centroidX, resolution, light);
    const weight = m.glob.size / totalSize;
    dx += gradient * m.leca.lightMetabolism! * weight;
  }
  return toComponent(dx, 0);
}

function computeIntegrity(members: { glob: IndividuatedGlob }[], resolution: number, height: number): DriveComponent {
  if (members.length < 2) return zeroComponent();
  let mostStable = members[0]!;
  let leastStable = members[0]!;
  let totalStability = 0;
  for (const m of members) {
    totalStability += m.glob.stability;
    if (m.glob.stability > mostStable.glob.stability) mostStable = m;
    if (m.glob.stability < leastStable.glob.stability) leastStable = m;
  }
  const avgStability = totalStability / members.length;
  if (mostStable === leastStable) return zeroComponent();

  // Direction: from the least stable member toward the most stable
  // one, shortest toroidal path.
  const wrappedDx = toroidalDelta(mostStable.glob.centroidX, leastStable.glob.centroidX, resolution);
  const wrappedDy = toroidalDelta(mostStable.glob.centroidY, leastStable.glob.centroidY, height);
  const length = Math.hypot(wrappedDx, wrappedDy);
  if (length === 0) return zeroComponent();

  // Magnitude: how unstable the organism is overall (1 - avgStability),
  // not the raw distance between members -- integrity is a drive to
  // seek a more stable configuration, strongest exactly when the
  // organism's own average stability is low.
  const restlessness = 1 - avgStability;
  const scale = restlessness / length;
  return toComponent(wrappedDx * scale, wrappedDy * scale);
}

/**
 * Social drive: reuses findSexualReproductionCandidates directly as the
 * sole "who is close enough to matter" test, rather than a second,
 * separately-invented proximity check -- an earlier version of this
 * function used its own organism-centroid-based distance/threshold,
 * which doesn't match the real criterion (sexual-reproduction.ts
 * checks the closest NICHE pair between two organisms, using each
 * niche's own radius, not an aggregate organism-level one) and could
 * diverge from it in either direction.
 *
 * Every pair findSexualReproductionCandidates returns is, by that
 * function's own definition, already "close enough to plausibly
 * interact" -- there is no further subset of "nearby but not a
 * candidate" to distinguish (an earlier version of this function tried
 * to split on that distinction, which turned out to be vacuous once
 * checked against how encounter range actually works). So the only
 * real, already-grounded asymmetry left to drive attraction vs.
 * repulsion is size, reusing the exact comparison reproduction.ts's own
 * winner/loser rule already treats as significant: a larger neighbor is
 * who reproduction.ts already says wins the encounter, so repulsion
 * from it (avoid being the structurally disadvantaged side); a
 * same-or-smaller neighbor is a reachable, non-threatening partner, and
 * approaching it is the only way this organism's own reproduction can
 * happen at all.
 */
function computeSocial(
  organism: Organism,
  field: ProximityField,
  lecaCandidates: readonly LecaCandidateNiche[],
  options?: DriveOptions,
): DriveComponent {
  const resolution = field.resolution;
  const height = field.height ?? resolution;
  const myMembers = organismMembers(organism, field, lecaCandidates);
  const { x: myX, y: myY, totalSize: mySize } = organismCentroid(myMembers);

  const myMemberSet = new Set(organism.memberGlobIds);
  const isMine = (o: Organism): boolean => o.memberGlobIds.some((id) => myMemberSet.has(id));

  let dx = 0;
  let dy = 0;

  const candidateOptions = options?.aggregateReach ? { aggregateReach: true } : undefined;
  for (const candidate of findSexualReproductionCandidates(field, lecaCandidates, candidateOptions)) {
    const mine = isMine(candidate.organismA) ? candidate.organismA : isMine(candidate.organismB) ? candidate.organismB : undefined;
    if (!mine) continue;
    const other = mine === candidate.organismA ? candidate.organismB : candidate.organismA;

    const otherMembers = organismMembers(other, field, lecaCandidates);
    const { x: otherX, y: otherY, totalSize: otherSize } = organismCentroid(otherMembers);

    const wrappedDx = toroidalDelta(otherX, myX, resolution);
    const wrappedDy = toroidalDelta(otherY, myY, height);
    const distance = Math.hypot(wrappedDx, wrappedDy);
    if (distance === 0) continue;

    const ratio = otherSize / mySize;
    const sign = otherSize > mySize ? -1 : 1; // repel from larger, approach same-or-smaller

    let magnitude = ratio;
    if (options?.closenessScaledSocial) {
      // The real threshold this exact candidate pair was found within
      // (see DriveOptions.closenessScaledSocial's doc comment) -- not a
      // new, invented distance scale.
      const myRadius = Math.sqrt(mySize / Math.PI);
      const otherRadius = Math.sqrt(otherSize / Math.PI);
      const contactSpan = (myRadius + otherRadius) * ENCOUNTER_RADII_MULTIPLIER;
      const closeness = contactSpan / Math.max(candidate.distance, 1e-6);
      magnitude *= closeness;
    }

    dx += sign * (wrappedDx / distance) * magnitude;
    dy += sign * (wrappedDy / distance) * magnitude;
  }

  return toComponent(dx, dy);
}

/**
 * Computes one organism's current net drive: sustenance (if real
 * channels are available) + integrity + social, each independently
 * inspectable via `components`. See this module's own header comment
 * for what each component means and is grounded in.
 */
export function computeDrive(
  organism: Organism,
  field: ProximityField & { channels?: Readonly<Record<string, Float64Array>> },
  lecaCandidates: readonly LecaCandidateNiche[],
  options?: DriveOptions,
): Drive {
  if (organism.memberGlobIds.length < 2) {
    throw new Error("computeDrive: organism must have at least 2 members (see multicellular.ts's own bar)");
  }
  const resolution = field.resolution;
  const height = field.height ?? resolution;
  const members = organismMembers(organism, field, lecaCandidates);

  const sustenance = field.channels
    ? computeSustenance(members, field.channels, resolution, height)
    : undefined;
  const integrity = computeIntegrity(members, resolution, height);
  const social = computeSocial(organism, field, lecaCandidates, options);
  const light = options?.light ? computeLight(members, resolution, options.light) : undefined;

  const hunger = options?.hungerMultiplier ?? 1;
  const dx = ((sustenance?.dx ?? 0) + integrity.dx + social.dx + (light?.dx ?? 0)) * hunger;
  const dy = ((sustenance?.dy ?? 0) + integrity.dy + social.dy + (light?.dy ?? 0)) * hunger;

  const components: Drive["components"] = {
    ...(sustenance ? { sustenance } : {}),
    integrity,
    social,
    ...(light ? { light } : {}),
  };

  return { dx, dy, magnitude: Math.hypot(dx, dy), components };
}
