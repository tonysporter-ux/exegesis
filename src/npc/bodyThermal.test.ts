/**
 * PROVENANCE: ported verbatim (no logic changes) from the same source
 * as `bodyThermal.ts` (see its header) -- `body-thermal.test.ts` on
 * `exegesis-unified`'s `drive-web-w1` branch.
 */

import { describe, expect, it } from "vitest";
import {
  BODY_REGIONS,
  createThermalBody,
  stepThermalBody,
  stepThermalCoarse,
} from "./bodyThermal";

describe("§12 Thermal Body Map — permanent physiology body-check suite (learning OFF)", () => {
  it("defines 20 anatomical regions whose surface area shares sum to 1.0", () => {
    expect(BODY_REGIONS.length).toBe(20);
    const totalArea = BODY_REGIONS.reduce((s, r) => s + r.areaShare, 0);
    expect(totalArea).toBeCloseTo(1.0, 5);
  });

  it("10°C still, dry, naked: shivers and reaches mild hypothermia (< 35°C) in hours, not pinned at fever", () => {
    const b = createThermalBody();
    let shiverAt: number | null = null;
    let hypoAt: number | null = null;
    for (let h = 0; h < 24; h++) {
      stepThermalBody(b, { airTempC: 10, windSpeed: 0, wetness: 0, insulation: 0 });
      if (shiverAt === null && b.shiverRate > 0) shiverAt = h;
      if (hypoAt === null && b.coreTempC < 35.0) hypoAt = h;
    }
    expect(shiverAt).not.toBeNull();
    expect(shiverAt!).toBeGreaterThanOrEqual(1);
    expect(shiverAt!).toBeLessThanOrEqual(6);
    expect(hypoAt).not.toBeNull();
    expect(hypoAt!).toBeGreaterThanOrEqual(4);
    expect(hypoAt!).toBeLessThanOrEqual(24);
  });

  it("extremities (hands & feet) cool faster and report stronger cold signals than torso/back", () => {
    const b = createThermalBody();
    for (let h = 0; h < 6; h++) {
      stepThermalBody(b, { airTempC: 4, windSpeed: 0.4, wetness: 0, insulation: 0 });
    }
    expect(b.regions.l_hand.skinTempC).toBeLessThan(b.regions.chest.skinTempC);
    expect(b.regions.l_foot.skinTempC).toBeLessThan(b.regions.back.skinTempC);
    expect(b.regions.l_hand.coldSignal).toBeGreaterThan(b.regions.back.coldSignal);
    expect(b.regions.lips.coldSignal).toBeGreaterThan(b.regions.l_thigh.coldSignal);
  });

  it("wind and wetness accelerate cooling (wet > wind > still dry), and insulation protects", () => {
    const run = (windSpeed: number, wetness: number, insulation = 0) => {
      const b = createThermalBody();
      for (let h = 0; h < 4; h++) {
        stepThermalBody(b, { airTempC: 10, windSpeed, wetness, insulation });
      }
      return b.coreTempC;
    };
    const stillDry = run(0, 0);
    const windyDry = run(0.95, 0);
    const stillWet = run(0, 1.0);
    const insulated = run(0.95, 1.0, 0.85);
    expect(windyDry).toBeLessThan(stillDry);
    expect(stillWet).toBeLessThan(windyDry);
    expect(insulated).toBeGreaterThan(stillWet);
  });

  it("rewarming restores 37°C and turns shivering & cold urgency OFF", () => {
    const b = createThermalBody();
    for (let h = 0; h < 6; h++) {
      stepThermalBody(b, { airTempC: 8, windSpeed: 0.6, wetness: 0, insulation: 0 });
    }
    expect(b.shiverRate).toBeGreaterThan(0);
    expect(b.coldUrgency).toBeGreaterThan(0.2);

    for (let h = 0; h < 18; h++) {
      stepThermalBody(b, { airTempC: 27, windSpeed: 0, wetness: 0, insulation: 0 });
    }
    expect(b.coreTempC).toBeGreaterThan(36.6);
    expect(b.shiverRate).toBe(0);
    expect(b.coldUrgency).toBeLessThan(0.15);
  });

  it("42°C sunny heat activates sweating and caps runaway core temperature", () => {
    const b = createThermalBody();
    for (let h = 0; h < 10; h++) {
      stepThermalBody(b, { airTempC: 42, windSpeed: 0.1, wetness: 0, insulation: 0 });
    }
    expect(b.sweatRate).toBeGreaterThan(0.1);
    expect(b.water).toBeLessThan(100);
    expect(b.coreTempC).toBeLessThan(40.5);
  });

  it("inherited cold sensitivity gene produces distinct cold urgency under identical conditions", () => {
    const low = createThermalBody(0.6);
    const high = createThermalBody(1.5);
    for (let h = 0; h < 4; h++) {
      stepThermalBody(low, { airTempC: 12, windSpeed: 0.2, wetness: 0, insulation: 0 });
      stepThermalBody(high, { airTempC: 12, windSpeed: 0.2, wetness: 0, insulation: 0 });
    }
    expect(high.coldUrgency).toBeGreaterThan(low.coldUrgency);
  });

  it("coarse summary mode matches fine 20-region core temperature identically", () => {
    const fine = createThermalBody();
    const coarse = createThermalBody();
    const env = { airTempC: 8, windSpeed: 0.5, wetness: 0.2, insulation: 0.3 };
    for (let h = 0; h < 10; h++) {
      stepThermalBody(fine, env);
      stepThermalCoarse(coarse, env);
    }
    expect(coarse.coreTempC).toBeCloseTo(fine.coreTempC, 10);
  });

  it("(a) fed + fur hide + sheltered from wind at 0–5 °C nights survives indefinitely (>= 35.5 °C) and uses more energy", () => {
    const bCold = createThermalBody();
    const bWarm = createThermalBody();
    let coldEnergyBurned = 0;
    let warmEnergyBurned = 0;

    // 14 days (1344 x 15-min ticks): 12h 0°C night / 12h 8°C day, sheltered (wind=0.15), fur hide (ins=0.92)
    for (let t = 0; t < 14 * 96; t++) {
      const isDay = (t % 96) >= 16 && (t % 96) < 64;
      const beforeC = bCold.energy;
      stepThermalBody(
        bCold,
        { airTempC: isDay ? 8 : 0, windSpeed: 0.15, wetness: 0, insulation: 0.92 },
        0.25,
      );
      coldEnergyBurned += beforeC - bCold.energy;
      bCold.energy = 100; // fed

      const beforeW = bWarm.energy;
      stepThermalBody(
        bWarm,
        { airTempC: 26, windSpeed: 0, wetness: 0, insulation: 0 },
        0.25,
      );
      warmEnergyBurned += beforeW - bWarm.energy;
      bWarm.energy = 100;

      expect(bCold.alive).toBe(true);
      expect(bCold.coreTempC).toBeGreaterThanOrEqual(35.5);
      expect(bCold.impaired).toBe(false);
    }
    expect(coldEnergyBurned).toBeGreaterThan(warmEnergyBurned);
  });

  it("(b) fed + shivering in dry calm cold exhausts energy before core collapses; wet wind kills with energy left", () => {
    const bDry = createThermalBody();
    let dryEnergyZeroAt: number | null = null;
    let dryDiedAt: number | null = null;
    for (let t = 0; t < 200; t++) {
      stepThermalBody(bDry, { airTempC: 0, windSpeed: 0, wetness: 0, insulation: 0 }, 0.25);
      if (dryEnergyZeroAt === null && bDry.energy <= 2) dryEnergyZeroAt = t;
      if (dryDiedAt === null && !bDry.alive) dryDiedAt = t;
    }
    expect(dryEnergyZeroAt).not.toBeNull();
    expect(dryDiedAt).not.toBeNull();
    expect(dryEnergyZeroAt!).toBeLessThan(dryDiedAt!);

    // Contrast: wet + wind at 0 °C overwhelms shivering and kills with energy still > 50
    const bWet = createThermalBody();
    for (let t = 0; t < 100; t++) {
      stepThermalBody(bWet, { airTempC: 0, windSpeed: 0.95, wetness: 1.0, insulation: 0 }, 0.25);
      if (!bWet.alive) break;
    }
    expect(bWet.alive).toBe(false);
    expect(bWet.energy).toBeGreaterThan(50);
  });

  it("(c) naked sheltered at 0–5 °C survives one night at risk, deteriorates over several", () => {
    const b = createThermalBody();
    // 1st night: 12h at 2 °C sheltered, starting fed
    for (let t = 0; t < 48; t++) {
      stepThermalBody(b, { airTempC: 2, windSpeed: 0.05, wetness: 0, insulation: 0 }, 0.25);
    }
    expect(b.alive).toBe(true);
    expect(b.coreTempC).toBeLessThan(36.0);

    // Over 4 more nights without external heat or extra food, core collapses
    for (let t = 0; t < 4 * 96; t++) {
      const isDay = (t % 96) >= 16 && (t % 96) < 64;
      stepThermalBody(b, { airTempC: isDay ? 10 : 2, windSpeed: 0.05, wetness: 0, insulation: 0 }, 0.25);
    }
    expect(b.alive).toBe(false);
  });

  it("(d) clinical hypothermia (core < 35.0 °C) sets impaired flag and rewarming clears it", () => {
    const b = createThermalBody();
    for (let t = 0; t < 15; t++) {
      stepThermalBody(b, { airTempC: 2, windSpeed: 0.8, wetness: 0.8, insulation: 0 }, 0.25);
    }
    expect(b.alive).toBe(true);
    expect(b.coreTempC).toBeLessThan(35.0);
    expect(b.impaired).toBe(true);

    for (let h = 0; h < 20; h++) {
      stepThermalBody(b, { airTempC: 30, windSpeed: 0, wetness: 0, insulation: 0.5 });
    }
    expect(b.coreTempC).toBeGreaterThanOrEqual(35.0);
    expect(b.impaired).toBe(false);
  });
});
