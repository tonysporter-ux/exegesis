/**
 * PROVENANCE: ported verbatim (no logic changes) from the same source
 * as `ingredients.ts` (see its header) -- `ingredients.test.ts` on
 * `exegesis-unified`'s `drive-web-w1` branch. Self-contained, no soil/
 * tree dependency, so nothing was omitted here (unlike
 * `bodyGeometry.test.ts`).
 */

import { describe, expect, it } from "vitest";
import {
  applyThermalShock,
  BASE_INGREDIENTS,
  computeMaterialProps,
  computeMicrobeGrowthFactor,
  createMaterialObject,
  LATENT_HEAT_VAP_MJ_KG,
  stepDrying,
  stepHeatBudget,
  stepLeaching,
  type BaseIngredientDef,
} from "./ingredients";

describe("§20 Ingredients v2 & §21 Early-Priority Physics (review fixes)", () => {
  it("1. tracks cooking per ingredient: mud with 5% protein sets ONLY protein at 80 °C, never sinters clay", () => {
    const mudProt = createMaterialObject(
      "mud_prot",
      { clay_minerals: 0.95, protein: 0.05 },
      { porosity: 0.35, grainSizeMm: 0.01, tempC: 20 },
    );
    const hardBefore = computeMaterialProps(mudProt).hardnessMohs;
    const air = { o2Kg: 10 };
    // Deliver just enough heat to hold ~80 °C (well above protein 65 °C, far below clay 550 °C)
    stepHeatBudget(mudProt, 0.055, 20, air, 1.0);
    expect(mudProt.structure.tempC).toBeGreaterThan(68);
    expect(mudProt.structure.tempC).toBeLessThan(150);
    expect(mudProt.structure.transformedByIngredient["protein"] ?? 0).toBeGreaterThan(0.2);
    expect(mudProt.structure.transformedByIngredient["clay_minerals"] ?? 0).toBe(0);

    // Hardness must barely budge (only 5% protein set, not pottery!)
    const hardAfter = computeMaterialProps(mudProt).hardnessMohs;
    expect(hardAfter).toBeLessThan(hardBefore * 1.1);

    // Firing above 550 °C transforms clay minerals and hardens strongly
    stepHeatBudget(mudProt, 0.85, 20, air, 2.0);
    expect(mudProt.structure.transformedByIngredient["clay_minerals"] ?? 0).toBeGreaterThan(0.2);
    expect(computeMaterialProps(mudProt).hardnessMohs).toBeGreaterThan(hardBefore * 1.5);
  });

  it("2. fibre stops drying shrink-cracks and boosts tension strength beyond simple average", () => {
    const pureClay = createMaterialObject(
      "clay_only",
      { clay_minerals: 1.0, water: 0.5 },
      { porosity: 0.55, grainSizeMm: 0.005, fibreAlign: 0 },
    );
    const adobe = createMaterialObject(
      "clay_fibre",
      { clay_minerals: 0.95, cellulose: 0.05, water: 0.5 },
      { porosity: 0.55, grainSizeMm: 0.005, fibreAlign: 0.9 },
    );

    const pPureDry = computeMaterialProps(
      createMaterialObject("pure_d", { clay_minerals: 1.0 }, { porosity: 0.55, fibreAlign: 0 }),
    );
    const pAdobeUnaligned = computeMaterialProps(
      createMaterialObject("adobe_u", { clay_minerals: 0.95, cellulose: 0.05 }, { porosity: 0.55, fibreAlign: 0 }),
    );
    const pAdobeRef = computeMaterialProps(
      createMaterialObject("adobe_d", { clay_minerals: 0.95, cellulose: 0.05 }, { porosity: 0.55, fibreAlign: 0.9 }),
    );
    // Aligned composite fibre tension exceeds both pure clay and unaligned mixture average
    expect(pAdobeRef.tensStrengthMPa).toBeGreaterThan(pPureDry.tensStrengthMPa * 2);
    expect(pAdobeRef.tensStrengthMPa).toBeGreaterThan(pAdobeUnaligned.tensStrengthMPa * 1.3);

    // Fast drying in hot dry wind
    stepDrying(pureClay, { ambientTempC: 40, dtHours: 3, relativeHumidity: 0.1, windSpeed: 0.8 });
    stepDrying(adobe, { ambientTempC: 40, dtHours: 3, relativeHumidity: 0.1, windSpeed: 0.8 });
    expect(adobe.structure.crackDamage).toBeLessThan(pureClay.structure.crackDamage * 0.6);
  });

  it("3. real heat budget: boiling consumes 2.26 MJ/kg; tinder→kindling→log sustains fire while wet log dies", () => {
    // Boiling check: 1 kg water at 100 °C + 1.13 MJ boils ~0.5 kg steam and stays pinned <= 100 °C
    const potWater = createMaterialObject("water_pot", { water: 1.0 }, { tempC: 100 });
    const rBoil = stepHeatBudget(potWater, 1.13, 20, { o2Kg: 10 }, 0.25);
    expect(rBoil.steamOutKg).toBeCloseTo(1.13 / LATENT_HEAT_VAP_MJ_KG, 1);
    expect(rBoil.tempAfterC).toBeGreaterThanOrEqual(98);
    expect(rBoil.tempAfterC).toBeLessThanOrEqual(100.01);

    // Self-sustaining fire chain: tinder → kindling → dry log (outside spark only on step 0!)
    const tinder = createMaterialObject("tinder", { cellulose: 0.15 }, { surfaceAreaM2: 3.0, porosity: 0.6, tempC: 20 });
    const kindling = createMaterialObject("kindling", { cellulose: 0.4, lignin: 0.1 }, { surfaceAreaM2: 0.8, porosity: 0.35, tempC: 20 });
    const dryLog = createMaterialObject("dry_log", { cellulose: 1.2, lignin: 0.8 }, { surfaceAreaM2: 0.35, porosity: 0.25, tempC: 20 });
    const wetLog = createMaterialObject("wet_log", { cellulose: 1.2, lignin: 0.8, water: 1.8 }, { surfaceAreaM2: 0.35, porosity: 0.25, tempC: 20 });

    const air = { o2Kg: 20 };
    let rT = stepHeatBudget(tinder, 0.25, 20, air, 0.25); // initial spark ONLY on tinder
    let logEverBurned = false;
    for (let step = 0; step < 12; step++) {
      const rK = stepHeatBudget(kindling, rT.radiantHeatOutMJ * 0.45, 20, air, 0.25);
      const rL = stepHeatBudget(dryLog, rK.radiantHeatOutMJ * 0.55, 20, air, 0.25);
      if (rL.burning) logEverBurned = true;
      rT = stepHeatBudget(tinder, 0, 20, air, 0.25);
    }
    expect(logEverBurned).toBe(true);

    // Same initial spark applied to wet log dies out because boiling drains the heat budget
    const rWet0 = stepHeatBudget(wetLog, 0.25, 20, { o2Kg: 20 }, 0.25);
    expect(rWet0.burning).toBe(false);
    expect(rWet0.tempAfterC).toBeLessThan(100);
  });

  it("4. thermal shock cracks hot brittle rock dropped in cold water, not when cooled slowly", () => {
    const quenched = createMaterialObject("rock_q", { silica: 1.0 }, { porosity: 0.02, grainSizeMm: 0.05, tempC: 300 });
    const slow = createMaterialObject("rock_s", { silica: 1.0 }, { porosity: 0.02, grainSizeMm: 0.05, tempC: 300 });

    const dmgQ = applyThermalShock(quenched, 10, 2); // 2-second quench in cold water
    const dmgS = applyThermalShock(slow, 10, 3600); // 1-hour slow air cooling
    expect(dmgQ).toBeGreaterThan(0.1);
    expect(dmgS).toBe(0);
    expect(quenched.structure.crackDamage).toBeGreaterThan(slow.structure.crackDamage);
  });

  it("5. combustion draws real O₂ from airPool, counts CO₂ mass incl. O₂, and halts when air runs out", () => {
    const fuel = createMaterialObject("wood", { cellulose: 1.0 }, { surfaceAreaM2: 1.0, tempC: 350 });
    const air = { o2Kg: 5.0 };
    const r = stepHeatBudget(fuel, 0, 20, air, 1.0);
    const burned = 1.0 - (fuel.composition["cellulose"] ?? 0);
    expect(r.o2ConsumedKg).toBeGreaterThan(burned); // 1.185 kg O₂ per kg cellulose fuel
    expect(air.o2Kg).toBeCloseTo(5.0 - r.o2ConsumedKg, 9);
    // Total gas+soot exceeds burned fuel mass because it includes drawn O₂!
    expect(r.smokeGasOutKg + r.smokeSootOutKg).toBeGreaterThan(burned * 1.9);
    expect(r.massDriftKg).toBeLessThan(1e-9);

    // Exhausted air pool extinguishes fire
    const smothered = createMaterialObject("wood2", { cellulose: 1.0 }, { surfaceAreaM2: 1.0, tempC: 400 });
    const rEmpty = stepHeatBudget(smothered, 0, 20, { o2Kg: 0 }, 1.0);
    expect(rEmpty.burning).toBe(false);
    expect(rEmpty.o2ConsumedKg).toBe(0);
    expect(rEmpty.massDriftKg).toBeLessThan(1e-9);
  });

  it("6. drying depends on relative humidity and wind speed", () => {
    const humid = createMaterialObject("h", { clay_minerals: 1.0, water: 0.5 }, { surfaceAreaM2: 0.5 });
    const dryCalm = createMaterialObject("dc", { clay_minerals: 1.0, water: 0.5 }, { surfaceAreaM2: 0.5 });
    const dryWind = createMaterialObject("dw", { clay_minerals: 1.0, water: 0.5 }, { surfaceAreaM2: 0.5 });

    const sHum = stepDrying(humid, { ambientTempC: 25, dtHours: 2, relativeHumidity: 1.0, windSpeed: 0.8 });
    const sCalm = stepDrying(dryCalm, { ambientTempC: 25, dtHours: 2, relativeHumidity: 0.2, windSpeed: 0.0 });
    const sWind = stepDrying(dryWind, { ambientTempC: 25, dtHours: 2, relativeHumidity: 0.2, windSpeed: 0.9 });

    expect(sHum).toBe(0);
    expect(sWind).toBeGreaterThan(sCalm * 2);
  });

  it("7 & 8. water activity depressed by both sugar and salt; microbe growth requires digestible food", () => {
    const bareWetClay = createMaterialObject("bare", { clay_minerals: 1.0, water: 0.8 }, { porosity: 0.6, tempC: 30 });
    expect(computeMicrobeGrowthFactor(bareWetClay)).toBe(0); // nothing to eat!

    const dampProt = createMaterialObject("prot", { protein: 1.0, water: 1.1 }, { porosity: 0.6, tempC: 30 });
    const salted = createMaterialObject("salt", { protein: 1.0, salts: 0.8, water: 1.1 }, { porosity: 0.6, tempC: 30 });
    const sugared = createMaterialObject("sugar", { protein: 1.0, sugar_starch: 1.5, water: 1.1 }, { porosity: 0.6, tempC: 30 });

    const awPlain = computeMaterialProps(dampProt).waterActivity;
    const awSalt = computeMaterialProps(salted).waterActivity;
    const awSugar = computeMaterialProps(sugared).waterActivity;
    expect(awSalt).toBeLessThan(awPlain * 0.6);
    expect(awSugar).toBeLessThan(awPlain * 0.6);
    expect(computeMicrobeGrowthFactor(dampProt)).toBeGreaterThan(0.7);
    expect(computeMicrobeGrowthFactor(salted)).toBeLessThan(0.2);
    expect(computeMicrobeGrowthFactor(sugared)).toBeLessThan(0.2);
  });

  it("9. invented ingredient works with ZERO new code & specific [E] citations exist for all base ingredients", () => {
    for (const def of Object.values(BASE_INGREDIENTS)) {
      expect(def.source).toContain("[E]");
      expect(def.source.length).toBeGreaterThan(25);
    }
    const customRegistry: Record<string, BaseIngredientDef> = {
      ...BASE_INGREDIENTS,
      synth_glass_x9: {
        id: "synth_glass_x9", group: "mineral", densityKgM3: 2400, heatCapacityJkgK: 800, conductivityWmK: 1.0,
        thermalExpansionPerK: 11e-6, stiffnessGPa: 68, compStrengthMPa: 800, tensStrengthMPa: 40, bendStrengthMPa: 60,
        brittleness: 0.99, wetPlasticity: 0, dryShrinkage: 0, fibreStrength: 0, hardnessMohs: 6.5, solubility: 0, grainBonding: 0.2,
        energyMJkg: 0, ignitionTempC: null, o2PerKgFuel: 0, transformTempC: 900, transformStrengthMult: 1.2,
        digestibility: 0, decayRatePerHr: 0, ashFraction: 1, acidityBias: 0, osmoticFactor: 0,
        source: "[E] synthetic test glass (custom registry)",
      },
    };
    const obj = createMaterialObject("mystery", { synth_glass_x9: 1.0 }, { porosity: 0.01, grainSizeMm: 0.005 });
    expect(computeMaterialProps(obj, customRegistry).fractureMode).toBe("conchoidal");
    const l = stepLeaching(obj, 1.0, 25, 1.0, customRegistry);
    expect(l.massDriftKg).toBeLessThan(1e-9);
  });

  it("10. invented fibre (synth_bast_f7) gets the exact same crack-stopping & tension benefit with ZERO name checks", () => {
    const customRegistry: Record<string, BaseIngredientDef> = {
      ...BASE_INGREDIENTS,
      synth_bast_f7: {
        id: "synth_bast_f7", group: "organic", densityKgM3: 1450, heatCapacityJkgK: 1300, conductivityWmK: 0.14,
        thermalExpansionPerK: 3.5e-6, stiffnessGPa: 15, compStrengthMPa: 42, tensStrengthMPa: 110, bendStrengthMPa: 85,
        brittleness: 0.2, wetPlasticity: 0.08, dryShrinkage: 0.05, fibreStrength: 0.95, hardnessMohs: 1.8, solubility: 0,
        grainBonding: 0.22, energyMJkg: 17, ignitionTempC: 265, o2PerKgFuel: 1.18, transformTempC: 215,
        digestibility: 0.1, decayRatePerHr: 0.002, ashFraction: 0.02, acidityBias: 0, osmoticFactor: 0,
        source: "[E] synthetic fibre test ingredient (custom registry)",
      },
    };
    const pureClay = createMaterialObject("c_only", { clay_minerals: 1.0, water: 0.5 }, { porosity: 0.55, grainSizeMm: 0.005, fibreAlign: 0 });
    const withSynth = createMaterialObject("c_synth", { clay_minerals: 0.95, synth_bast_f7: 0.05, water: 0.5 }, { porosity: 0.55, grainSizeMm: 0.005, fibreAlign: 0.9 });
    const pUnaligned = computeMaterialProps(
      createMaterialObject("c_su", { clay_minerals: 0.95, synth_bast_f7: 0.05 }, { porosity: 0.55, fibreAlign: 0 }),
      customRegistry,
    );
    const pAligned = computeMaterialProps(
      createMaterialObject("c_sa", { clay_minerals: 0.95, synth_bast_f7: 0.05 }, { porosity: 0.55, fibreAlign: 0.9 }),
      customRegistry,
    );
    expect(pAligned.tensStrengthMPa).toBeGreaterThan(pUnaligned.tensStrengthMPa * 1.3);
    stepDrying(pureClay, { ambientTempC: 40, dtHours: 3, relativeHumidity: 0.1, windSpeed: 0.8 }, 1, customRegistry);
    stepDrying(withSynth, { ambientTempC: 40, dtHours: 3, relativeHumidity: 0.1, windSpeed: 0.8 }, 1, customRegistry);
    expect(withSynth.structure.crackDamage).toBeLessThan(pureClay.structure.crackDamage * 0.6);
  });
});
