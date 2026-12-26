/**
 * PROVENANCE: ported verbatim (no logic changes) from the same source
 * as `bodyNeeds.ts` (see its header) -- `body-needs.test.ts` on
 * `exegesis-unified`'s `drive-web-w1` branch.
 */

import { describe, expect, it } from "vitest";
import {
  createBodyNeeds,
  dominantDrive,
  feedBody,
  hydrateBody,
  stepBodyNeeds,
} from "./bodyNeeds";

const COMFORT = { airTempC: 27, windSpeed: 0, wetness: 0, insulation: 0.3 };

describe("§12 Step 2 Body Needs & Hormones — permanent body-check suite (learning OFF)", () => {
  it("hunger: strong urge within 24h, survives weeks (14+ days), weakness grows, eating turns it OFF", () => {
    const b = createBodyNeeds();
    // Stay hydrated while testing pure starvation
    for (let h = 0; h < 24 * 14; h++) {
      if (h % 6 === 0) hydrateBody(b, 10);
      stepBodyNeeds(b, { ...COMFORT, sleeping: h % 24 >= 16 });
      if (h === 23) {
        expect(b.hungerUrgency).toBeGreaterThan(0.4);
      }
    }
    expect(b.alive).toBe(true);
    expect(b.fatReserve).toBeLessThan(60);
    expect(b.strength).toBeLessThan(0.95);

    const before = b.hungerUrgency;
    feedBody(b, 1.0);
    expect(b.hungerUrgency).toBeLessThan(before);
  });

  it("thirst: urgent within 24h, fatal in ~3–4 days (70–100h), faster in 42°C heat, drinking turns it OFF", () => {
    const mild = createBodyNeeds();
    let mildFatalAt: number | null = null;
    for (let h = 0; h < 140; h++) {
      stepBodyNeeds(mild, COMFORT);
      if (h === 23) expect(mild.thirstUrgency).toBeGreaterThan(0.4);
      if (!mild.alive) {
        mildFatalAt = h;
        break;
      }
    }
    expect(mild.causeOfDeath).toBe("dehydration");
    expect(mildFatalAt).not.toBeNull();
    expect(mildFatalAt!).toBeGreaterThanOrEqual(70);
    expect(mildFatalAt!).toBeLessThanOrEqual(100);

    // 42°C heat triggers sweating -> fatal significantly sooner!
    const hot = createBodyNeeds();
    let hotFatalAt: number | null = null;
    for (let h = 0; h < 140; h++) {
      stepBodyNeeds(hot, { airTempC: 42, windSpeed: 0.1, wetness: 0, insulation: 0 });
      if (!hot.alive) {
        hotFatalAt = h;
        break;
      }
    }
    expect(hotFatalAt).not.toBeNull();
    expect(hotFatalAt!).toBeLessThan(mildFatalAt!);

    // Drinking immediately reduces thirstUrgency
    const d = createBodyNeeds();
    for (let h = 0; h < 24; h++) stepBodyNeeds(d, COMFORT);
    const before = d.thirstUrgency;
    hydrateBody(d, 40);
    expect(d.thirstUrgency).toBeLessThan(before * 0.4);
  });

  it("fatigue: sleep pressure builds over ~16 waking hours and clears over ~8h sleep", () => {
    const b = createBodyNeeds();
    for (let h = 0; h < 16; h++) {
      stepBodyNeeds(b, { ...COMFORT, sleeping: false });
    }
    expect(b.sleepPressure).toBeGreaterThan(0.75);
    expect(b.fatigueUrgency).toBeGreaterThan(0.7);

    for (let h = 0; h < 8; h++) {
      stepBodyNeeds(b, { ...COMFORT, sleeping: true });
    }
    expect(b.sleepPressure).toBeLessThan(0.15);
    expect(b.fatigueUrgency).toBeLessThan(0.1);
  });

  it("sex drive: present in safe fed adult, 0 in children, suppressed by cold/hunger/danger", () => {
    const child = createBodyNeeds({ ageYears: 8 });
    stepBodyNeeds(child, { ...COMFORT, companionship: 0.8 });
    expect(child.lifeStage).toBe("child");
    expect(child.sexHormone).toBe(0);
    expect(child.sexUrgency).toBe(0);

    const adult = createBodyNeeds({ ageYears: 24 });
    stepBodyNeeds(adult, { ...COMFORT, companionship: 0.8 });
    const safeSex = adult.sexUrgency;
    expect(safeSex).toBeGreaterThan(0.2);

    // Threat suppresses sex drive sharply
    stepBodyNeeds(adult, { ...COMFORT, threat: 0.9 });
    expect(adult.sexUrgency).toBeLessThan(safeSex * 0.2);

    // Acute cold stress (+4 °C for 6 h) sharply suppresses libido via HPA/sympathetic load.
    // Verified qualitative support:
    //   - PubMed 42477174 (Int J Impot Res. 2026 Jul 20, doi:10.1038/s41443-026-01279-8) [V]:
    //     "Acute physiological stress induces predictable, transient reductions in testosterone and
    //      temporary impairments in sexual function, primarily driven by sympathetic nervous system
    //      activation, hypothalamic-pituitary-adrenal axis engagement, and energy imbalance."
    //   - PMC5057046 (CEJU 2016) [V]: "Males under stress may exhibit suppression of testosterone
    //     secretion, spermatogenesis, and libido [3]." (winter vs summer ejaculations 2.31 vs 7.16 ≈ 0.32×)
    // Exact numeric `< safeSex * 0.35` acute 6 h cutoff is [T] (not directly measured in either paper).
    const coldAdult = createBodyNeeds({ ageYears: 24 });
    for (let h = 0; h < 6; h++) {
      stepBodyNeeds(coldAdult, { airTempC: 4, windSpeed: 0.6, wetness: 0, insulation: 0 });
    }
    expect(coldAdult.sexUrgency).toBeLessThan(safeSex * 0.35);
    expect(dominantDrive(coldAdult)).toBe("cold");
  });

  it("drive priority: acute cold, heat, and thirst beat hunger, which beats fatigue and sex", () => {
    const b = createBodyNeeds({ ageYears: 24 });
    // Safe, fed, rested adult -> sex is present and can lead
    stepBodyNeeds(b, COMFORT);
    expect(dominantDrive(b)).toBe("sex");

    // Hungry beats sex
    b.bloodSugar = 0.25;
    b.hungerUrgency = 0.7;
    b.sexUrgency = 0.35;
    expect(dominantDrive(b)).toBe("hunger");

    // Thirst beats hunger
    b.thirstUrgency = 0.8;
    expect(dominantDrive(b)).toBe("thirst");

    // Acute cold beats hunger
    b.thirstUrgency = 0;
    b.thermal.coldUrgency = 0.85;
    expect(dominantDrive(b)).toBe("cold");
  });
});
