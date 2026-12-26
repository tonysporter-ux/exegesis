/**
 * PROVENANCE: verbatim-logic port from the same separate workspace as
 * `@ecology/driveWeb.ts` and `@ecology/ingredients.ts` (see their own
 * headers) -- `body-geometry.ts`, `exegesis-unified`, branch
 * `drive-web-w1`, commit `79f35e4`. Brought in because
 * `world-engine/src/drive-web/rogers-paradox.ts` (ported as
 * `@npc/rogersParadox.ts`, see its own header) imports four of this
 * file's functions directly.
 *
 * SCOPE CUT, stated plainly: the source file also has a `SoilPatch`-
 * dependent pair, `digSoilHole`/`postOverturningResistanceNm` (its
 * "approved addition" #3, post-in-ground fixity), which needs
 * `soil-and-tree.ts` -- a file NOT ported in this increment (nothing
 * `rogers-paradox.ts` uses needs it, and this project has no other use
 * for soil/tree mechanics yet). Both functions, and the `SoilPatch`
 * import, are left out here rather than ported with a stub type that
 * would drift from the real one. The source file's own test suite had
 * one test exercising that pair; this project's ported test suite
 * (`bodyGeometry.test.ts`) omits that one test for the same reason,
 * stated there too.
 *
 * Original header follows, unchanged:
 *
 * Shared Real Object Geometry & Contact Layer (designed with §23 tree internodes).
 *
 * One primitive (`BodySegment`) represents living tree branches, felled logs, poles,
 * stone slabs, woven panels, and draped hides. Detaching a branch clears `parentNodeId`
 * and drops it into the exact same resting/contact physics -- zero object replacement.
 *
 * Includes the 5 approved additions (this port has 4 of 5 -- see SCOPE CUT above):
 *   1. Lashing contacts (fibre ties carrying tensile load, failing beyond tie strength).
 *   2. Weaving + mud adhesion (flexible members between posts; mud sticks via clay/fibre props).
 *   3. Post-in-ground fixity (requires `digSoilHole`) -- NOT ported, see SCOPE CUT above.
 *   4. Slope- & material-dependent rain shedding (flat leaf roofs leak, steep ones shed).
 *   5. Body-derived carry limits (mass & length from body strength; supports cooperative lifts).
 *
 * Strictly deterministic, zero solution/shelter names in solver logic.
 */

import { BASE_INGREDIENTS, computeMaterialProps, type MaterialObject } from "./ingredients";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BodySegment {
  readonly id: number;
  /** Present only while attached to a living tree (§23); undefined once broken/loose. */
  parentNodeId?: number | undefined;
  origin: Vec3;
  dir: Vec3; // unit vector
  readonly lengthM: number;
  readonly radiusM: number;
  /** Optional width for sheet/slab coverings (m). */
  readonly widthM: number;
  readonly massKg: number;
  readonly material: MaterialObject;
  /** Applied vertical load on top of this segment (kg, e.g. snow/upper pieces). */
  externalLoadKg: number;
  /** Burial depth if set into a dug soil hole (m). */
  buriedDepthM: number;
  /** Adhered mud mass from weaving/daubing (kg). */
  adheredMudKg: number;
}

export type ContactKind = "ground" | "support" | "lashing" | "woven" | "post_in_ground";

export interface ContactJoint {
  readonly id: number;
  readonly kind: ContactKind;
  readonly aId: number;
  readonly bId: number | null; // null for ground/soil
  /** Static friction coefficient μ_s (derived from surface/wetness). */
  readonly frictionMu: number;
  /** Tie/joint breaking strength in Newtons (for `lashing` / `woven`). */
  readonly strengthN: number;
  /** Current applied load in Newtons. */
  loadN: number;
  /** True once failed/slipped. */
  intact: boolean;
}

export interface SoilHole {
  readonly depthM: number;
  readonly radiusM: number;
  readonly displacedSoilKg: number;
}

const G = 9.81;

function norm(v: Vec3): Vec3 {
  const m = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / m, y: v.y / m, z: v.z / m };
}

export function segmentEnd(s: BodySegment): Vec3 {
  return {
    x: s.origin.x + s.dir.x * s.lengthM,
    y: s.origin.y + s.dir.y * s.lengthM,
    z: s.origin.z + s.dir.z * s.lengthM,
  };
}

/**
 * 1. Pole leaning check (standard ladder statics against a smooth vertical support):
 *    Angle θ from vertical holds iff tan(θ) ≤ 2 · μ_s (when wet, μ_s drops and poles slide).
 */
export function evaluateLeanStability(
  segment: BodySegment,
  frictionMu: number,
): { holds: boolean; angleFromVerticalDeg: number; maxHoldAngleDeg: number } {
  const d = norm(segment.dir);
  const cosT = Math.max(0, Math.min(1, Math.abs(d.z)));
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const tanT = cosT > 1e-6 ? sinT / cosT : Infinity;
  const maxTan = Math.max(0.05, 2 * frictionMu);
  return {
    holds: tanT <= maxTan,
    angleFromVerticalDeg: +((Math.atan2(sinT, cosT) * 180) / Math.PI).toFixed(2),
    maxHoldAngleDeg: +((Math.atan(maxTan) * 180) / Math.PI).toFixed(2),
  };
}

/**
 * 2. Broken branch handoff (§23 → loose log):
 *    Detaches `parentNodeId` and drops segment straight to ground z = radiusM with exact mass preserved.
 */
export function detachBranchToLog(branch: BodySegment): BodySegment {
  const flatDir = norm({ x: branch.dir.x, y: branch.dir.y, z: 0 });
  return {
    ...branch,
    parentNodeId: undefined,
    origin: { x: branch.origin.x, y: branch.origin.y, z: Math.max(branch.radiusM, 0.01) },
    dir: flatDir,
  };
}

/**
 * 3. Lashing contact derived from the tying material's tensile strength & fibre fraction.
 */
export function createLashingJoint(
  id: number,
  aId: number,
  bId: number,
  tieMaterial: MaterialObject,
  wraps = 3,
): ContactJoint {
  const props = computeMaterialProps(tieMaterial, BASE_INGREDIENTS);
  // Real cord/vine lashing capacity scales with tensile strength, fibre alignment, and wraps
  const effAreaM2 = 1.5e-5 * Math.max(1, wraps); // ~4.4 mm cord cross-section per wrap
  const strengthN = Math.max(5, props.tensStrengthMPa * 1e6 * effAreaM2 * (0.3 + 0.7 * props.fibreFrac));
  return {
    id,
    kind: "lashing",
    aId,
    bId,
    frictionMu: 0.45 + 0.25 * props.fibreFrac,
    strengthN: +strengthN.toFixed(2),
    loadN: 0,
    intact: true,
  };
}

export function stepJointLoads(joints: ContactJoint[], segments: ReadonlyMap<number, BodySegment>): number {
  let failed = 0;
  for (const j of joints) {
    if (!j.intact) continue;
    const a = segments.get(j.aId);
    const b = j.bId !== null ? segments.get(j.bId) : null;
    const totalMass = (a ? a.massKg + a.externalLoadKg + a.adheredMudKg : 0) + (b ? b.externalLoadKg * 0.5 : 0);
    j.loadN = +(totalMass * G).toFixed(2);
    if (j.kind === "lashing" && j.loadN > j.strengthN) {
      j.intact = false;
      failed += 1;
    }
  }
  return failed;
}

/**
 * 4. Pile collapse check:
 *    A supporting base segment fails if vertical load exceeds its compressive/bending capacity,
 *    or if stacked load creates an unstable overhang; collapsed pieces drop to ground height.
 */
export function resolvePileCollapse(segments: BodySegment[]): { collapsedIds: number[] } {
  const collapsedIds: number[] = [];
  for (const s of segments) {
    if (s.origin.z <= s.radiusM + 0.02) continue;
    const props = computeMaterialProps(s.material, BASE_INGREDIENTS);
    const loadKg = s.massKg + s.externalLoadKg + s.adheredMudKg;
    const loadN = loadKg * G;
    // Simplified beam capacity (scales with bending/compressive strength × r³ / L)
    const sectionMod = (Math.PI * Math.pow(Math.max(0.015, s.radiusM), 3)) / 4;
    const maxMomentNm = Math.max(20, props.bendStrengthMPa * 1e6 * sectionMod * 0.25);
    const momentNm = (loadN * Math.max(0.2, s.lengthM)) / 8;
    if (momentNm > maxMomentNm || loadKg > Math.max(25, props.compStrengthMPa * 6)) {
      s.origin = { x: s.origin.x, y: s.origin.y, z: Math.max(s.radiusM, 0.01) };
      s.dir = norm({ x: s.dir.x, y: s.dir.y, z: 0 });
      collapsedIds.push(s.id);
    }
  }
  return { collapsedIds };
}

/**
 * 6. Weaving & mud adhesion (daubing):
 *    Flexible members (low stiffness, high fibreFrac) can weave between posts.
 *    Mud adheres proportionally to clay plasticity (water-dependent) × weave fibre grip.
 */
export function applyMudToWeave(
  weaveSegment: BodySegment,
  mudMaterial: MaterialObject,
  appliedMudKg: number,
): { adheredKg: number; droppedKg: number } {
  const weaveProps = computeMaterialProps(weaveSegment.material, BASE_INGREDIENTS);
  const mudProps = computeMaterialProps(mudMaterial, BASE_INGREDIENTS);
  const adhesion = Math.max(0, Math.min(1, mudProps.plasticity * 0.75 + weaveProps.fibreFrac * 0.45));
  const adheredKg = appliedMudKg * adhesion;
  const droppedKg = appliedMudKg - adheredKg;
  weaveSegment.adheredMudKg += adheredKg;
  return { adheredKg: +adheredKg.toFixed(4), droppedKg: +droppedKg.toFixed(4) };
}

/**
 * 7. Slope- and material-dependent rain shedding on sheet coverings.
 *    Porous fibrous mats leak heavily when flat (`slopeDeg < 20°`), but shed well when steep (`≥ 45°`).
 *    Non-porous materials (dense stone/cured hide) shed even at gentler slopes.
 */
export function evaluateRainShedding(
  sheetMaterial: MaterialObject,
  slopeFromHorizontalDeg: number,
): { shedFraction: number; leakFraction: number } {
  const props = computeMaterialProps(sheetMaterial, BASE_INGREDIENTS);
  const slopeN = Math.max(0, Math.min(1, slopeFromHorizontalDeg / 60));
  const porosityPenalty = props.effectivePorosity; // 0..1 (higher = leaks more when flat)
  // Flat porous mat leaks (~0.15 shed); steep porous mat sheds (~0.88 shed); waterproof sheet sheds ≥ 0.90
  const shed = Math.max(
    0.05,
    Math.min(0.99, (1 - porosityPenalty * 0.85) + porosityPenalty * 0.8 * Math.pow(slopeN, 0.85)),
  );
  return { shedFraction: +shed.toFixed(3), leakFraction: +(1 - shed).toFixed(3) };
}

/**
 * 8. Carry limits derived from body strength (and cooperative helpers).
 */
export function bodyCarryLimit(
  bodyStrength: number,
  helpers = 0,
): { maxMassKg: number; maxLengthM: number } {
  const effPeople = Math.max(1, 1 + Math.max(0, helpers));
  const baseMassKg = 28 * Math.max(0.25, Math.min(1.2, bodyStrength)); // ~28 kg single healthy adult [E]
  return {
    maxMassKg: +(baseMassKg * effPeople * (helpers > 0 ? 0.9 : 1.0)).toFixed(2),
    maxLengthM: +(2.6 + Math.min(helpers, 3) * 1.4).toFixed(2),
  };
}

export function canCarrySegment(
  segment: BodySegment,
  bodyStrength: number,
  helpers = 0,
): boolean {
  const lim = bodyCarryLimit(bodyStrength, helpers);
  const totalMass = segment.massKg + segment.adheredMudKg;
  return totalMass <= lim.maxMassKg && segment.lengthM <= lim.maxLengthM;
}

/**
 * 9. Ray-based physical shelter evaluation (zero "shelter" labels!).
 *    Checks overhead rain ray + 4 horizontal wind rays against segment bounding envelopes.
 *    A flat board lying on the ground (`topZ < headZ`) blocks 0 rain & 0 wind.
 */
export function evaluateRayShelter(
  segments: readonly BodySegment[],
  npcPos: Vec3,
  npcHeightM = 1.6,
): { rainBlock: number; windBlock: number; overheadCover: number } {
  const headZ = npcPos.z + npcHeightM * 0.85;
  const torsoZ = npcPos.z + npcHeightM * 0.5;
  let rainBlock = 0;
  let windHits = 0;
  const dirs = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ];

  for (const s of segments) {
    const end = segmentEnd(s);
    const minX = Math.min(s.origin.x, end.x) - Math.max(s.radiusM, s.widthM * 0.5);
    const maxX = Math.max(s.origin.x, end.x) + Math.max(s.radiusM, s.widthM * 0.5);
    const minY = Math.min(s.origin.y, end.y) - Math.max(s.radiusM, s.widthM * 0.5);
    const maxY = Math.max(s.origin.y, end.y) + Math.max(s.radiusM, s.widthM * 0.5);
    const maxZ = Math.max(s.origin.z, end.z) + s.radiusM;

    // Overhead rain ray: segment must sit ABOVE the NPC head and cover (npcPos.x, npcPos.y)
    if (maxZ > headZ && npcPos.x >= minX && npcPos.x <= maxX && npcPos.y >= minY && npcPos.y <= maxY) {
      const slopeDeg = Math.abs((Math.asin(Math.max(-1, Math.min(1, s.dir.z))) * 180) / Math.PI);
      const shed = evaluateRainShedding(s.material, slopeDeg).shedFraction;
      rainBlock = Math.max(rainBlock, shed);
    }
  }

  for (const d of dirs) {
    let blocked = 0;
    for (const s of segments) {
      const end = segmentEnd(s);
      const minZ = Math.min(s.origin.z, end.z) - s.radiusM;
      const maxZ = Math.max(s.origin.z, end.z) + s.radiusM;
      if (maxZ < torsoZ * 0.7 || minZ > headZ) continue;
      const cx = (s.origin.x + end.x) * 0.5 - npcPos.x;
      const cy = (s.origin.y + end.y) * 0.5 - npcPos.y;
      const proj = cx * d.x + cy * d.y;
      if (proj > 0.05 && proj < 2.5) {
        const perp = Math.abs(cx * -d.y + cy * d.x);
        if (perp <= Math.max(0.4, s.widthM * 0.6 + s.radiusM)) {
          blocked = Math.max(blocked, 0.85);
        }
      }
    }
    windHits += blocked;
  }
  const windBlock = +(windHits / dirs.length).toFixed(3);
  const overheadCover = +((rainBlock + windBlock) * 0.5).toFixed(3);
  return { rainBlock: +rainBlock.toFixed(3), windBlock, overheadCover };
}
