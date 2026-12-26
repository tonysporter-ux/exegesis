/**
 * PROVENANCE: ported from the same source as `bodyGeometry.ts` (see
 * its header) -- `body-geometry.test.ts` on `exegesis-unified`'s
 * `drive-web-w1` branch. One test from the original file ("digging
 * soil hole conserves mass and increases post overturning resistance")
 * is OMITTED here, along with its `digSoilHole`/`postOverturningResistanceNm`/
 * `SoilPatch` imports -- see `bodyGeometry.ts`'s header for why that
 * pair was not ported. Every other test is unchanged in logic, only
 * renumbered since the omitted test is simply absent rather than
 * replaced by a stub.
 */

import { describe, expect, it } from "vitest";
import { createMaterialObject } from "./ingredients";
import {
  applyMudToWeave,
  canCarrySegment,
  createLashingJoint,
  detachBranchToLog,
  evaluateLeanStability,
  evaluateRainShedding,
  evaluateRayShelter,
  resolvePileCollapse,
  stepJointLoads,
  type BodySegment,
} from "./bodyGeometry";

const WOOD = createMaterialObject("wood_1", { cellulose: 0.72, lignin: 0.28 }, { porosity: 0.35, fibreAlign: 0.85 });
const THATCH = createMaterialObject("thatch_1", { cellulose: 0.9, lignin: 0.1 }, { porosity: 0.85, fibreAlign: 0.7 });
const HIDE = createMaterialObject("hide_1", { protein: 0.75, fat_oil: 0.25 }, { porosity: 0.18 });
const CORD = createMaterialObject("cord_1", { cellulose: 0.92, lignin: 0.08 }, { porosity: 0.25, fibreAlign: 0.95 });
const WET_MUD = createMaterialObject("mud_1", { clay_minerals: 0.7, silica: 0.15, water: 0.15 }, { porosity: 0.4 });
const DRY_SAND = createMaterialObject("sand_1", { silica: 1.0 }, { porosity: 0.45 });

function mkSeg(over: Partial<BodySegment> & Pick<BodySegment, "id" | "origin" | "dir">): BodySegment {
  return {
    lengthM: 2.0,
    radiusM: 0.05,
    widthM: 0.1,
    massKg: 6,
    material: WOOD,
    externalLoadKg: 0,
    buriedDepthM: 0,
    adheredMudKg: 0,
    ...over,
  };
}

describe("Shared BodySegment Geometry & Contact Physics Layer", () => {
  it("1. pole leans or slides depending on angle and friction", () => {
    const steep = mkSeg({ id: 1, origin: { x: 0, y: 0, z: 0 }, dir: { x: 0.35, y: 0, z: 0.937 } }); // ~20°
    const flat = mkSeg({ id: 2, origin: { x: 0, y: 0, z: 0 }, dir: { x: 0.86, y: 0, z: 0.51 } }); // ~59°
    expect(evaluateLeanStability(steep, 0.5).holds).toBe(true);
    expect(evaluateLeanStability(flat, 0.5).holds).toBe(false);
    // Wet slick ground (low friction) makes even a steeper lean slide
    expect(evaluateLeanStability(steep, 0.1).holds).toBe(false);
  });

  it("2. pile collapses when overloaded", () => {
    const weakElevated = mkSeg({
      id: 1,
      origin: { x: 0, y: 0, z: 1.2 },
      dir: { x: 1, y: 0, z: 0 },
      radiusM: 0.02,
      massKg: 4,
      externalLoadKg: 140,
    });
    const res = resolvePileCollapse([weakElevated]);
    expect(res.collapsedIds).toContain(1);
    expect(weakElevated.origin.z).toBeLessThanOrEqual(0.05);
  });

  it("3. broken §23 branch detaches and becomes a resting log with conserved mass", () => {
    const branch = mkSeg({
      id: 99,
      parentNodeId: 12,
      origin: { x: 1.0, y: 0.5, z: 4.5 },
      dir: { x: 0.7, y: 0.1, z: 0.7 },
      massKg: 11.2,
    });
    const log = detachBranchToLog(branch);
    expect(log.parentNodeId).toBeUndefined();
    expect(log.origin.z).toBeCloseTo(log.radiusM, 4);
    expect(log.massKg).toBe(branch.massKg);
  });

  it("4. lashed frame holds modest load and fails beyond tie tensile strength", () => {
    const beam = mkSeg({ id: 1, origin: { x: 0, y: 0, z: 1.5 }, dir: { x: 1, y: 0, z: 0 }, massKg: 5, externalLoadKg: 5 });
    const tie = createLashingJoint(1, 1, 2, CORD, 2);
    const map = new Map([[1, beam]]);
    expect(stepJointLoads([tie], map)).toBe(0);
    expect(tie.intact).toBe(true);
    beam.externalLoadKg = 5000; // far above cord tensile capacity
    expect(stepJointLoads([tie], map)).toBe(1);
    expect(tie.intact).toBe(false);
  });

  it("5. weaving + mud adhesion uses clay plasticity and fibre grip (not silica or water alone)", () => {
    const WET_SAND = createMaterialObject("wet_sand_1", { silica: 0.85, water: 0.15 }, { porosity: 0.45 });
    const wattle = mkSeg({ id: 1, origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 1 }, material: THATCH });
    const wetClayRes = applyMudToWeave(wattle, WET_MUD, 10);
    const wetSandRes = applyMudToWeave(mkSeg({ id: 2, origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 1 }, material: THATCH }), WET_SAND, 10);
    const drySandRes = applyMudToWeave(mkSeg({ id: 3, origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 1 }, material: THATCH }), DRY_SAND, 10);
    expect(wetClayRes.adheredKg).toBeGreaterThan(wetSandRes.adheredKg);
    expect(wetClayRes.adheredKg).toBeGreaterThan(drySandRes.adheredKg);
    expect(wetClayRes.adheredKg + wetClayRes.droppedKg).toBeCloseTo(10, 6);
  });

  it("6. steep covering sheds rain where flat porous covering leaks", () => {
    const flat = evaluateRainShedding(THATCH, 5);
    const steep = evaluateRainShedding(THATCH, 52);
    const hideFlat = evaluateRainShedding(HIDE, 5);
    expect(steep.shedFraction).toBeGreaterThan(flat.shedFraction + 0.4);
    expect(hideFlat.shedFraction).toBeGreaterThan(flat.shedFraction);
  });

  it("7. carry limits respect mass and length from body strength (cooperative lift increases capacity)", () => {
    const heavyLongBeam = mkSeg({ id: 1, origin: { x: 0, y: 0, z: 0 }, dir: { x: 1, y: 0, z: 0 }, massKg: 42, lengthM: 3.4 });
    expect(canCarrySegment(heavyLongBeam, 1.0, 0)).toBe(false);
    expect(canCarrySegment(heavyLongBeam, 1.0, 1)).toBe(true);
  });

  it("8. ray-based shelter check gives 0 for flat board and high cover for leaned frame + sheet", () => {
    const flatBoard = mkSeg({
      id: 1,
      origin: { x: -1, y: 0, z: 0.05 },
      dir: { x: 1, y: 0, z: 0 },
      widthM: 1.4,
      material: HIDE,
    });
    const npcPos = { x: 0, y: 0, z: 0 };
    const flatRes = evaluateRayShelter([flatBoard], npcPos);
    expect(flatRes.rainBlock).toBe(0);
    expect(flatRes.windBlock).toBe(0);

    const roofSheet = mkSeg({
      id: 2,
      origin: { x: -0.9, y: 0, z: 1.75 },
      dir: { x: 0.85, y: 0, z: 0.52 },
      lengthM: 2.2,
      widthM: 1.8,
      material: HIDE,
    });
    const sideWall = mkSeg({
      id: 3,
      origin: { x: -0.9, y: 0, z: 0 },
      dir: { x: 0, y: 0, z: 1 },
      lengthM: 1.9,
      widthM: 1.6,
      material: WOOD,
    });
    const frameRes = evaluateRayShelter([roofSheet, sideWall], npcPos);
    expect(frameRes.rainBlock).toBeGreaterThan(0.75);
    expect(frameRes.windBlock).toBeGreaterThan(0);
    expect(frameRes.overheadCover).toBeGreaterThan(flatRes.overheadCover + 0.4);
  });
});
