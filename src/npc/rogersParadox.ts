/**
 * PROVENANCE: ported verbatim (no logic changes) from `exegesis-unified`'s
 * `drive-web-w1` branch (commit `79f35e4`),
 * `packages/world-engine/src/drive-web/rogers-paradox.ts` -- see
 * `@ecology/driveWeb.ts`'s header for the same workspace's provenance.
 *
 * HONEST SCOPING NOTE (read before treating this as "the physics
 * version" of this project's own foraging-tradition work): this file
 * contains TWO genuinely separate things, and only one of them is
 * physically grounded.
 *
 *  - `verifyPhysicalLeanToSkill` is a one-shot sanity check that a
 *    specific 4-segment lean-to (pole + crosspiece + covering + side
 *    wall) is physically coherent under `@ecology/bodyGeometry.ts`'s
 *    real statics/material model (it holds its lean angle, its lashing
 *    doesn't exceed cord tensile strength, it actually blocks rain and
 *    wind). This is where the "real physics" actually lives.
 *
 *  - `runRogersParadoxExperiment` -- the actual Rogers'-paradox
 *    population simulation this module is named for -- does NOT call
 *    into that physics at all. Its per-step "did this agent advance"
 *    probabilities (`soloP`, the `0.045 * imitationGene` copy chance,
 *    the 0.12 copy-slip rate) are plain hardcoded constants, exactly
 *    the same kind of stated, invented free parameter this project's
 *    OWN `foragingStrategy.ts`/`foragingTradition.ts` already use
 *    (epsilon, statusWeight, misconformProbability, etc.) -- not
 *    numbers derived from `evaluateLeanStability`/`createLashingJoint`
 *    at all. The two parts share a module and a theme (a hard-won,
 *    multi-step shelter-building skill) but are computationally
 *    unconnected. Stating this plainly rather than letting the
 *    physics-verification function's presence imply the population
 *    experiment is physics-driven too.
 *
 * ALSO NOT DONE in this port: wiring either function into this
 * project's own `Npc`/`Knot` architecture. `runRogersParadoxExperiment`
 * is self-contained (its own tiny `{ step, imitationGene, elder }`
 * agent record, not an `Npc`) -- exactly the same "standalone lab
 * module, not yet wired to Npc" status `src/ecology/odeTarget.ts` and
 * `src/ecology/individualModel.ts` already have in this project. This
 * is a real, usable comparison with this project's own
 * `foragingTradition.ts` conformist-transmission result (see this
 * module's test file for both run side by side), not a replacement for
 * it or an integration into `npcLoop.ts` -- that would be separate,
 * future work requiring an actual design decision about how a
 * generation-based, step-based skill model would map onto this
 * project's knot-event-based belief architecture.
 *
 * Original header follows, unchanged:
 *
 * Rogers' Paradox Multi-Step Copying Experiment (lashed lean-to with steep covering).
 *
 * Tests the hypothesis that v7 observable inference copying (C8) pays off when a skill
 * is RARE and MULTI-STEP -- unlike easy solo survival in cold weather:
 *   Step 1: fetch pole & check carry limit (`canCarrySegment`)
 *   Step 2: lean pole at stable angle (`evaluateLeanStability`)
 *   Step 3: lash crosspiece with fibre cord (`createLashingJoint`)
 *   Step 4: drape steep covering & verify rain/wind block (`evaluateRayShelter`)
 *
 * Compares `solo` vs `v7_copy` across 3 overlapping generations.
 * Reports: discovery rate, spread speed (ticks to 50% adoption), and retention per generation.
 */

import { createRng } from "@core/rng";
import { createMaterialObject } from "@ecology/ingredients";
import {
  canCarrySegment,
  createLashingJoint,
  evaluateLeanStability,
  evaluateRayShelter,
  type BodySegment,
} from "@ecology/bodyGeometry";

const WOOD = createMaterialObject("rp_wood", { cellulose: 0.72, lignin: 0.28 }, { porosity: 0.35, fibreAlign: 0.85 });
const CORD = createMaterialObject("rp_cord", { cellulose: 0.92, lignin: 0.08 }, { porosity: 0.25, fibreAlign: 0.95 });
const HIDE = createMaterialObject("rp_hide", { protein: 0.75, fat_oil: 0.25 }, { porosity: 0.18 });

/** Verify physically via BodySegment + contacts that the target 4-step skill really works. */
export function verifyPhysicalLeanToSkill(): {
  carries: boolean;
  leanHolds: boolean;
  lashStrengthN: number;
  rainBlock: number;
  windBlock: number;
} {
  const pole: BodySegment = {
    id: 1, origin: { x: -0.9, y: 0, z: 0 }, dir: { x: 0.35, y: 0, z: 0.937 },
    lengthM: 2.1, radiusM: 0.045, widthM: 0.1, massKg: 7.5, material: WOOD,
    externalLoadKg: 0, buriedDepthM: 0, adheredMudKg: 0,
  };
  const cross: BodySegment = {
    id: 2, origin: { x: -0.9, y: -0.7, z: 1.75 }, dir: { x: 0, y: 1, z: 0 },
    lengthM: 1.6, radiusM: 0.04, widthM: 0.08, massKg: 4.5, material: WOOD,
    externalLoadKg: 0, buriedDepthM: 0, adheredMudKg: 0,
  };
  const sheet: BodySegment = {
    id: 3, origin: { x: -0.9, y: 0, z: 1.75 }, dir: { x: 0.85, y: 0, z: 0.52 },
    lengthM: 2.2, radiusM: 0.015, widthM: 1.8, massKg: 3.5, material: HIDE,
    externalLoadKg: 0, buriedDepthM: 0, adheredMudKg: 0,
  };
  const sideWall: BodySegment = {
    id: 4, origin: { x: -0.9, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 1 },
    lengthM: 1.9, radiusM: 0.04, widthM: 1.6, massKg: 6.0, material: WOOD,
    externalLoadKg: 0, buriedDepthM: 0, adheredMudKg: 0,
  };
  const lash = createLashingJoint(10, pole.id, cross.id, CORD, 3);
  const shelter = evaluateRayShelter([sheet, sideWall], { x: 0, y: 0, z: 0 });
  return {
    carries: canCarrySegment(pole, 1.0, 0),
    leanHolds: evaluateLeanStability(pole, 0.5).holds,
    lashStrengthN: lash.strengthN,
    rainBlock: shelter.rainBlock,
    windBlock: shelter.windBlock,
  };
}

export interface RogersRunResult {
  readonly mode: "solo" | "v7_copy";
  readonly seeds: number;
  readonly genRetention: [number, number, number]; // fraction holding full 4-step skill at end of gen 1, 2, 3
  readonly discoveredSeeds: number;
  readonly avgTicksToHalf: number | null;
}

export function runRogersParadoxExperiment(
  mode: "solo" | "v7_copy",
  seeds = 40,
  bandSize = 20,
  ticksPerGen = 240,
): RogersRunResult {
  const genTotals = [0, 0, 0];
  let discoveredSeeds = 0;
  const ticksToHalf: number[] = [];

  for (let s = 1; s <= seeds; s++) {
    const root = createRng(7000 + s * 37);
    const rngDisc = root.child("discover");
    const rngCopy = root.child("copy");
    const rngGene = root.child("gene");

    let agents = Array.from({ length: bandSize }, () => ({
      step: 0, // 0..4 completed steps
      imitationGene: 0.35 + rngGene.next() * 0.55,
      elder: false,
    }));

    let seedDiscovered = false;
    let halfTick: number | null = null;
    let globalTick = 0;

    for (let gen = 0; gen < 3; gen++) {
      if (gen > 0) {
        // Overlapping generations: keep 4 oldest/skilled elders, replace 16 with naive youth
        const sorted = [...agents].sort((a, b) => b.step - a.step);
        const elders = sorted.slice(0, 4).map((e) => ({ ...e, elder: true }));
        const youth = Array.from({ length: bandSize - 4 }, () => ({
          step: 0,
          imitationGene: 0.35 + rngGene.next() * 0.55,
          elder: false,
        }));
        agents = [...elders, ...youth];
      }

      for (let t = 0; t < ticksPerGen; t++) {
        globalTick++;
        for (let i = 0; i < agents.length; i++) {
          const a = agents[i]!;
          if (a.step === 4) {
            // Tiny skill loss / Tasmania drift risk in small bands
            if (rngDisc.next() < 0.0004) a.step = 3;
            continue;
          }
          // Solo trial: rare probability per step; harder to chain all 4 steps independently
          const soloP = a.step === 0 ? 0.012 : a.step === 1 ? 0.006 : a.step === 2 ? 0.003 : 0.002;
          if (rngDisc.next() < soloP) {
            a.step += 1;
          } else if (mode === "v7_copy") {
            // Observe skilled peers (observable outcome only, imperfect fidelity + imitationGene)
            const mentor = agents.find((m, j) => j !== i && m.step > a.step);
            if (mentor && rngCopy.next() < 0.045 * a.imitationGene) {
              // Imperfect copy: occasionally drops back instead of advancing (slip 0.12)
              if (rngCopy.next() > 0.12) a.step += 1;
            }
          }
        }
        const masters = agents.filter((x) => x.step === 4).length;
        if (masters > 0) seedDiscovered = true;
        if (halfTick === null && masters >= Math.ceil(bandSize * 0.5)) {
          halfTick = globalTick;
        }
      }

      genTotals[gen]! += agents.filter((x) => x.step === 4).length / bandSize;
    }

    if (seedDiscovered) discoveredSeeds += 1;
    if (halfTick !== null) ticksToHalf.push(halfTick);
  }

  return {
    mode,
    seeds,
    genRetention: [
      +(genTotals[0]! / seeds).toFixed(3),
      +(genTotals[1]! / seeds).toFixed(3),
      +(genTotals[2]! / seeds).toFixed(3),
    ],
    discoveredSeeds,
    avgTicksToHalf: ticksToHalf.length > 0
      ? +(ticksToHalf.reduce((a, b) => a + b, 0) / ticksToHalf.length).toFixed(1)
      : null,
  };
}
