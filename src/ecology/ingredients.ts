/**
 * PROVENANCE: verbatim-logic port from the same separate workspace as
 * `@ecology/driveWeb.ts` (see that file's header) -- `ingredients.ts`,
 * `exegesis-unified`, branch `drive-web-w1`, commit `79f35e4`. Zero
 * imports, pure/self-contained, reproduced here with no logic changes
 * (only this note added) because `@ecology/bodyGeometry.ts` (also
 * ported, see its own header) depends on it directly. Brought in as
 * part of the `rogers-paradox.ts` integration increment, at Tony's
 * request ("Yes. Do it").
 *
 * §20 Materials from Ingredients & Structure + §21 Early-Priority General Physics (v2).
 *
 * Zero hand-written material property lists, zero named recipes.
 * Every object is a map of ingredient masses (kg) + structure descriptors.
 * All derived properties are computed purely from base ingredient tables and structure,
 * cached by version key, and conserve total mass (including drawn O₂) to < 1e-9.
 *
 * Key physics upgrades from review:
 *   1. Per-ingredient thermal transform state (`transformedByIngredient[id]`), so 5% protein
 *      in 95% clay sets only the protein at 65 °C and never sinters the clay.
 *   2. Fibre stops drying shrink-cracking and bridges cracks under tension/bending.
 *   3. Real heat budget: thermal mass (`m * c_p`), conduction, latent heat of boiling (2.26 MJ/kg),
 *      and self-heating + radiant feedback so dry tinder→kindling→log sustains itself and wet logs die.
 *   4. Thermal shock cracking from |ΔT|, stiffness, thermal expansion, brittleness & conductivity.
 *   5. Stoichiometric O₂ drawn from an `airPool` during combustion: `burned + o2Drawn = gas + soot + ash`.
 *   6. Drying depends on relative humidity and wind speed.
 *   7. Water activity (`a_w`) depressed by both dissolved salt AND sugar.
 *   8. Microbe growth requires digestible organic mass.
 *
 * Pool mapping (§20.3):
 *   - steamOutKg   → M_vapour (Atmosphere 𝒜)
 *   - smokeGasOutKg (CO₂ incl. drawn O₂) → Bf (Atmosphere 𝒜)
 *   - smokeSootOutKg → D (particulate soot/char settling to soil D)
 *   - ashOutKg     → Pf / Pᵣ / Af mineral residue
 *
 * Strictly deterministic; zero Math.random.
 */

export type IngredientGroup = "mineral" | "organic" | "fluid";

export const LATENT_HEAT_VAP_MJ_KG = 2.26; // [E] NIST / IAPWS water enthalpy of vaporization at 100 °C, 1 atm

export interface BaseIngredientDef {
  readonly id: string;
  readonly group: IngredientGroup;
  /** True density kg/m³ [E]. */
  readonly densityKgM3: number;
  /** Specific heat capacity J/(kg·K) [E]. */
  readonly heatCapacityJkgK: number;
  /** Thermal conductivity W/(m·K) [E]. */
  readonly conductivityWmK: number;
  /** Linear thermal expansion coefficient 1/K [E]. */
  readonly thermalExpansionPerK: number;
  /** Young's modulus / stiffness GPa [E]. */
  readonly stiffnessGPa: number;
  /** Intrinsic compression strength MPa (0 for fluids) [E]. */
  readonly compStrengthMPa: number;
  /** Intrinsic tension strength MPa [E]. */
  readonly tensStrengthMPa: number;
  /** Intrinsic bending (flexural) strength MPa [E]. */
  readonly bendStrengthMPa: number;
  /** Brittleness 0..1 (1 = conchoidal/glassy fracture) [E]. */
  readonly brittleness: number;
  /** Plasticity coefficient 0..1 when wet (clay minerals high) [E]. */
  readonly wetPlasticity: number;
  /** Drying shrinkage strain 0..1 (clay minerals high) [E]. */
  readonly dryShrinkage: number;
  /** Fibrous crack-bridging capability 0..1 (cellulose high, minerals 0) [E]. */
  readonly fibreStrength: number;
  /** Mohs hardness 0..10 (0 for fluids) [E]. */
  readonly hardnessMohs: number;
  /** Solubility in water 0..1 [E]. */
  readonly solubility: number;
  /** Grain-bonding affinity 0..1 [E]. */
  readonly grainBonding: number;
  /** Higher heating value / metabolic energy content MJ/kg [E]. */
  readonly energyMJkg: number;
  /** Ignition temperature °C (null if non-flammable) [E]. */
  readonly ignitionTempC: number | null;
  /** Stoichiometric O₂ consumed per kg of combustible mass (excl. ash) [E]. */
  readonly o2PerKgFuel: number;
  /** Thermal transform threshold °C [E]. */
  readonly transformTempC: number | null;
  /** Numerical multipliers applied ONLY to this ingredient when transformed. */
  readonly transformHardnessMult?: number;
  readonly transformStrengthMult?: number;
  readonly transformSolubilityMult?: number;
  /** Digestibility 0..1 and base microbial decay rate (1/hr at optimum). */
  readonly digestibility: number;
  readonly decayRatePerHr: number;
  /** Non-combustible mineral ash fraction (0..1). */
  readonly ashFraction: number;
  /** Acid/base bias (-1 acidic .. +1 alkaline, 0 neutral). */
  readonly acidityBias: number;
  /** Osmotic a_w depression factor when dissolved (high for salts and simple sugars). */
  readonly osmoticFactor: number;
  /** Specific compound/property reference citation. */
  readonly source: string;
}

export const BASE_INGREDIENTS: Readonly<Record<string, BaseIngredientDef>> = {
  // --- Mineral ---
  silica: {
    id: "silica", group: "mineral", densityKgM3: 2650, heatCapacityJkgK: 730, conductivityWmK: 1.4,
    thermalExpansionPerK: 12.3e-6, stiffnessGPa: 72, compStrengthMPa: 1100, tensStrengthMPa: 48, bendStrengthMPa: 70,
    brittleness: 0.96, wetPlasticity: 0, dryShrinkage: 0, fibreStrength: 0, hardnessMohs: 7.0, solubility: 0.001, grainBonding: 0.1,
    energyMJkg: 0, ignitionTempC: null, o2PerKgFuel: 0, transformTempC: 1100, transformStrengthMult: 1.15,
    digestibility: 0, decayRatePerHr: 0, ashFraction: 1, acidityBias: 0, osmoticFactor: 0,
    source: "[E] α-quartz SiO₂: ρ=2650 kg/m³ (CRC 97th §4-87), c_p=730 J/kgK, α=12.3e-6/K, E=72 GPa, Mohs 7",
  },
  clay_minerals: {
    id: "clay_minerals", group: "mineral", densityKgM3: 2580, heatCapacityJkgK: 880, conductivityWmK: 0.9,
    thermalExpansionPerK: 5.5e-6, stiffnessGPa: 18, compStrengthMPa: 45, tensStrengthMPa: 3.5, bendStrengthMPa: 6,
    brittleness: 0.55, wetPlasticity: 0.92, dryShrinkage: 0.18, fibreStrength: 0, hardnessMohs: 2.2, solubility: 0.01, grainBonding: 0.78,
    energyMJkg: 0, ignitionTempC: null, o2PerKgFuel: 0, transformTempC: 550, transformHardnessMult: 2.4, transformStrengthMult: 2.8, transformSolubilityMult: 0.05,
    digestibility: 0, decayRatePerHr: 0, ashFraction: 1, acidityBias: 0.05, osmoticFactor: 0,
    source: "[E] kaolinite Al₂Si₂O₅(OH)₄: ρ=2580 kg/m³ (Mindat/CRC), dehydroxylation ~550 °C (Brindley & Nakahira), Mohs 2–2.5",
  },
  carbonate: {
    id: "carbonate", group: "mineral", densityKgM3: 2710, heatCapacityJkgK: 840, conductivityWmK: 1.2,
    thermalExpansionPerK: 8.0e-6, stiffnessGPa: 55, compStrengthMPa: 120, tensStrengthMPa: 9, bendStrengthMPa: 14,
    brittleness: 0.72, wetPlasticity: 0.08, dryShrinkage: 0.01, fibreStrength: 0, hardnessMohs: 3.0, solubility: 0.04, grainBonding: 0.62,
    energyMJkg: 0, ignitionTempC: null, o2PerKgFuel: 0, transformTempC: 850, transformHardnessMult: 0.7, transformSolubilityMult: 3.0,
    digestibility: 0, decayRatePerHr: 0, ashFraction: 0.56, acidityBias: 0.65, osmoticFactor: 0.05,
    source: "[E] calcite CaCO₃: ρ=2710 kg/m³ (CRC 97th), calcination ~850 °C (CaO/CaCO₃ = 0.56), Mohs 3",
  },
  iron_oxide: {
    id: "iron_oxide", group: "mineral", densityKgM3: 5240, heatCapacityJkgK: 650, conductivityWmK: 3.2,
    thermalExpansionPerK: 9.5e-6, stiffnessGPa: 140, compStrengthMPa: 400, tensStrengthMPa: 35, bendStrengthMPa: 50,
    brittleness: 0.75, wetPlasticity: 0.05, dryShrinkage: 0, fibreStrength: 0, hardnessMohs: 6.0, solubility: 0.002, grainBonding: 0.35,
    energyMJkg: 0, ignitionTempC: null, o2PerKgFuel: 0, transformTempC: 1150, transformStrengthMult: 1.8,
    digestibility: 0, decayRatePerHr: 0, ashFraction: 1, acidityBias: 0, osmoticFactor: 0,
    source: "[E] hematite Fe₂O₃: ρ=5240 kg/m³ (CRC 97th §4-68), c_p=650 J/kgK, Mohs 5.5–6.5",
  },
  salts: {
    id: "salts", group: "mineral", densityKgM3: 2160, heatCapacityJkgK: 860, conductivityWmK: 6.0,
    thermalExpansionPerK: 40e-6, stiffnessGPa: 38, compStrengthMPa: 35, tensStrengthMPa: 2.5, bendStrengthMPa: 4,
    brittleness: 0.85, wetPlasticity: 0, dryShrinkage: 0, fibreStrength: 0, hardnessMohs: 2.5, solubility: 0.98, grainBonding: 0.25,
    energyMJkg: 0, ignitionTempC: null, o2PerKgFuel: 0, transformTempC: 800,
    digestibility: 0, decayRatePerHr: 0, ashFraction: 1, acidityBias: 0, osmoticFactor: 1.0,
    source: "[E] halite NaCl: ρ=2160 kg/m³, α=40e-6/K, T_m=801 °C (CRC 97th), solubility 359 g/L @ 20 °C, saturated a_w≈0.75",
  },
  // --- Living matter ---
  cellulose: {
    id: "cellulose", group: "organic", densityKgM3: 1500, heatCapacityJkgK: 1350, conductivityWmK: 0.14,
    thermalExpansionPerK: 3.5e-6, stiffnessGPa: 14, compStrengthMPa: 45, tensStrengthMPa: 105, bendStrengthMPa: 82,
    brittleness: 0.25, wetPlasticity: 0.1, dryShrinkage: 0.06, fibreStrength: 0.95, hardnessMohs: 1.8, solubility: 0.0, grainBonding: 0.2,
    energyMJkg: 17.5, ignitionTempC: 260, o2PerKgFuel: 1.185, transformTempC: 210, transformStrengthMult: 0.65,
    digestibility: 0.15, decayRatePerHr: 0.004, ashFraction: 0.02, acidityBias: -0.05, osmoticFactor: 0,
    source: "[E] crystalline cellulose (C₆H₁₀O₅)ₙ: 6O₂/162g = 1.185 kg O₂/kg, HHV 17.5 MJ/kg (USDA Wood Handbook FPL-GTR-282)",
  },
  lignin: {
    id: "lignin", group: "organic", densityKgM3: 1350, heatCapacityJkgK: 1300, conductivityWmK: 0.16,
    thermalExpansionPerK: 4.0e-6, stiffnessGPa: 4.5, compStrengthMPa: 55, tensStrengthMPa: 35, bendStrengthMPa: 42,
    brittleness: 0.45, wetPlasticity: 0.05, dryShrinkage: 0.03, fibreStrength: 0.4, hardnessMohs: 2.1, solubility: 0.0, grainBonding: 0.55,
    energyMJkg: 26.0, ignitionTempC: 290, o2PerKgFuel: 1.9, transformTempC: 180, transformHardnessMult: 1.2,
    digestibility: 0.03, decayRatePerHr: 0.0008, ashFraction: 0.03, acidityBias: -0.1, osmoticFactor: 0,
    source: "[E] kraft/softwood lignin: HHV 25–27 MJ/kg (Phyllis2/ECN), pyrolysis onset ~180–200 °C, ρ=1350 kg/m³",
  },
  protein: {
    id: "protein", group: "organic", densityKgM3: 1350, heatCapacityJkgK: 1700, conductivityWmK: 0.22,
    thermalExpansionPerK: 8.0e-6, stiffnessGPa: 2.2, compStrengthMPa: 12, tensStrengthMPa: 28, bendStrengthMPa: 16,
    brittleness: 0.12, wetPlasticity: 0.25, dryShrinkage: 0.1, fibreStrength: 0.35, hardnessMohs: 1.2, solubility: 0.08, grainBonding: 0.35,
    energyMJkg: 17.0, ignitionTempC: 340, o2PerKgFuel: 1.4, transformTempC: 65, transformHardnessMult: 1.5, transformStrengthMult: 1.3,
    digestibility: 0.92, decayRatePerHr: 0.045, ashFraction: 0.04, acidityBias: -0.05, osmoticFactor: 0,
    source: "[E] collagen/myosin protein: denaturation 60–68 °C, Atwater 17 MJ/kg (USDA FoodData Central), ρ=1350 kg/m³",
  },
  fat_oil: {
    id: "fat_oil", group: "organic", densityKgM3: 910, heatCapacityJkgK: 2000, conductivityWmK: 0.17,
    thermalExpansionPerK: 20e-6, stiffnessGPa: 0.05, compStrengthMPa: 0.5, tensStrengthMPa: 0.2, bendStrengthMPa: 0.2,
    brittleness: 0.02, wetPlasticity: 0.6, dryShrinkage: 0, fibreStrength: 0, hardnessMohs: 0.2, solubility: 0.0, grainBonding: 0.15,
    energyMJkg: 37.5, ignitionTempC: 240, o2PerKgFuel: 2.88, transformTempC: 160,
    digestibility: 0.95, decayRatePerHr: 0.012, ashFraction: 0.0, acidityBias: -0.05, osmoticFactor: 0,
    source: "[E] triglyceride lipid (~C₅₇H₁₀₄O₆): 2.88 kg O₂/kg, Atwater 37 MJ/kg (USDA FoodData Central), ρ=910 kg/m³",
  },
  sugar_starch: {
    id: "sugar_starch", group: "organic", densityKgM3: 1550, heatCapacityJkgK: 1250, conductivityWmK: 0.25,
    thermalExpansionPerK: 10e-6, stiffnessGPa: 1.8, compStrengthMPa: 8, tensStrengthMPa: 3, bendStrengthMPa: 4,
    brittleness: 0.65, wetPlasticity: 0.35, dryShrinkage: 0.08, fibreStrength: 0, hardnessMohs: 1.5, solubility: 0.85, grainBonding: 0.4,
    energyMJkg: 16.5, ignitionTempC: 310, o2PerKgFuel: 1.07, transformTempC: 72, transformStrengthMult: 1.1, transformSolubilityMult: 0.6,
    digestibility: 0.98, decayRatePerHr: 0.06, ashFraction: 0.01, acidityBias: -0.1, osmoticFactor: 0.55,
    source: "[E] sucrose/starch (C₁₂H₂₂O₁₁/C₆H₁₀O₅): gelatinisation 65–75 °C, 16.5–17 MJ/kg (USDA), high osmotic a_w depression",
  },
  resin: {
    id: "resin", group: "organic", densityKgM3: 1080, heatCapacityJkgK: 1850, conductivityWmK: 0.19,
    thermalExpansionPerK: 15e-6, stiffnessGPa: 2.8, compStrengthMPa: 32, tensStrengthMPa: 24, bendStrengthMPa: 30,
    brittleness: 0.6, wetPlasticity: 0.15, dryShrinkage: 0.04, fibreStrength: 0, hardnessMohs: 2.3, solubility: 0.02, grainBonding: 0.88,
    energyMJkg: 34.0, ignitionTempC: 215, o2PerKgFuel: 2.55, transformTempC: 110, transformHardnessMult: 1.7, transformStrengthMult: 1.6,
    digestibility: 0.04, decayRatePerHr: 0.0005, ashFraction: 0.01, acidityBias: -0.3, osmoticFactor: 0,
    source: "[E] pine abietic acid rosin (C₂₀H₃₀O₂): ρ=1080 kg/m³, HHV ~34 MJ/kg, softening/cure ~110 °C (CRC/Ullmann)",
  },
  // --- Fluids ---
  water: {
    id: "water", group: "fluid", densityKgM3: 1000, heatCapacityJkgK: 4186, conductivityWmK: 0.6,
    thermalExpansionPerK: 69e-6, stiffnessGPa: 0, compStrengthMPa: 0, tensStrengthMPa: 0, bendStrengthMPa: 0,
    brittleness: 0, wetPlasticity: 0, dryShrinkage: 0, fibreStrength: 0, hardnessMohs: 0, solubility: 1.0, grainBonding: 0.05,
    energyMJkg: 0, ignitionTempC: null, o2PerKgFuel: 0, transformTempC: 100,
    digestibility: 0, decayRatePerHr: 0, ashFraction: 0, acidityBias: 0, osmoticFactor: 0,
    source: "[E] liquid water H₂O @ 20 °C: ρ=1000 kg/m³, c_p=4186 J/kgK, k=0.60 W/mK, L_v=2.26 MJ/kg (NIST/IAPWS)",
  },
  air: {
    id: "air", group: "fluid", densityKgM3: 1.2, heatCapacityJkgK: 1005, conductivityWmK: 0.026,
    thermalExpansionPerK: 3.4e-3, stiffnessGPa: 0, compStrengthMPa: 0, tensStrengthMPa: 0, bendStrengthMPa: 0,
    brittleness: 0, wetPlasticity: 0, dryShrinkage: 0, fibreStrength: 0, hardnessMohs: 0, solubility: 0.01, grainBonding: 0,
    energyMJkg: 0, ignitionTempC: null, o2PerKgFuel: 0, transformTempC: null,
    digestibility: 0, decayRatePerHr: 0, ashFraction: 0, acidityBias: 0, osmoticFactor: 0,
    source: "[E] dry air @ 20 °C, 1 atm: ρ=1.2 kg/m³, c_p=1005 J/kgK, k=0.026 W/mK (CRC 97th §6-17)",
  },
};

export interface MaterialStructure {
  grainSizeMm: number;
  porosity: number; // 0..0.95 void fraction
  layeringStrength: number; // 0..1
  fibreAlign: number; // 0..1 (aligned fibre stops drying cracks & bridges tension cracks)
  surfaceAreaM2: number;
  compressionRatio: number; // 0..1
  acidityPh: number; // 0..14
  tempC: number;
  /** Per-ingredient thermal transform progress (0..1 per ingredient id). */
  transformedByIngredient: Record<string, number>;
  /** Accumulated drying or thermal-shock crack damage (0..1). */
  crackDamage: number;
}

export interface MaterialObject {
  readonly id: string;
  readonly composition: Record<string, number>;
  readonly structure: MaterialStructure;
  version: number;
  cached?: { version: number; props: DerivedMaterialProps };
}

export interface DerivedMaterialProps {
  readonly totalMassKg: number;
  readonly solidMassKg: number;
  readonly waterMassKg: number;
  readonly digestibleMassFrac: number;
  readonly fibreFrac: number;
  readonly bulkDensityKgM3: number;
  readonly heatCapacityJkgK: number;
  readonly specificSurfaceArea: number;
  readonly effectivePorosity: number;
  readonly waterSaturation: number;
  readonly waterActivity: number; // a_w depressed by drying, dissolved salt, AND sugar
  readonly stiffnessGPa: number;
  readonly compStrengthMPa: number;
  readonly tensStrengthMPa: number;
  readonly bendStrengthMPa: number;
  readonly thermalExpansionPerK: number;
  readonly plasticity: number;
  readonly brittleness: number;
  readonly hardnessMohs: number;
  readonly conductivityWmK: number;
  readonly insulationR: number;
  readonly ignitionTempC: number | null;
  readonly energyMJkg: number;
  readonly fractureMode: "conchoidal" | "lamellar" | "fibrous" | "crumble";
  readonly acidityPh: number;
  readonly osmoticSoluteMassKg: number;
}

export interface AirPool {
  o2Kg: number;
}

export interface HeatStepResult {
  readonly steamOutKg: number; // → M_vapour
  readonly o2ConsumedKg: number; // drawn from AirPool
  readonly smokeGasOutKg: number; // CO₂ analogue (incl. drawn O₂) → Bf
  readonly smokeSootOutKg: number; // particulate soot/char → D
  readonly ashOutKg: number; // → Pf / Pᵣ / Af
  readonly energyReleasedMJ: number;
  readonly radiantHeatOutMJ: number; // available to warm neighbours
  readonly transformedByIngredientDelta: Record<string, number>;
  readonly tempAfterC: number;
  readonly burning: boolean;
  /** |afterMass + steam + gas + soot + ash - (beforeMass + o2Consumed)| — must be < 1e-9. */
  readonly massDriftKg: number;
}

export interface DryingOptions {
  ambientTempC: number;
  dtHours: number;
  /** Ambient relative humidity 0..1 (default 0.4). */
  relativeHumidity?: number;
  /** Ambient wind speed 0..1 (default 0.2). */
  windSpeed?: number;
}

export function createMaterialObject(
  id: string,
  composition: Record<string, number>,
  structure: Partial<MaterialStructure> = {},
): MaterialObject {
  return {
    id,
    composition: { ...composition },
    structure: {
      grainSizeMm: structure.grainSizeMm ?? 1.0,
      porosity: structure.porosity ?? 0.25,
      layeringStrength: structure.layeringStrength ?? 0,
      fibreAlign: structure.fibreAlign ?? 0,
      surfaceAreaM2: structure.surfaceAreaM2 ?? 0.1,
      compressionRatio: structure.compressionRatio ?? 0,
      acidityPh: structure.acidityPh ?? 7.0,
      tempC: structure.tempC ?? 20.0,
      transformedByIngredient: { ...(structure.transformedByIngredient ?? {}) },
      crackDamage: structure.crackDamage ?? 0,
    },
    version: 1,
  };
}

function getDef(id: string, registry: Readonly<Record<string, BaseIngredientDef>>): BaseIngredientDef {
  const def = registry[id];
  if (!def) throw new Error(`Unknown ingredient '${id}' in registry`);
  return def;
}

/** Computes (and caches) derived properties purely from ingredients + structure. */
export function computeMaterialProps(
  obj: MaterialObject,
  registry: Readonly<Record<string, BaseIngredientDef>> = BASE_INGREDIENTS,
): DerivedMaterialProps {
  if (obj.cached && obj.cached.version === obj.version) return obj.cached.props;

  const s = obj.structure;
  let totalMass = 0, solidMass = 0, waterMass = 0, digestibleMass = 0, osmoticMass = 0;
  let solidVol = 0, cpNum = 0, energyNum = 0;
  let voigtE = 0, reussEInv = 0, condSolidNum = 0, alphaNum = 0;
  let compBase = 0, tensBase = 0, bendBase = 0;
  let britNum = 0, plastNum = 0, hardNum = 0, bondNum = 0, acidNum = 0, fibreNum = 0;
  let igMin: number | null = null;

  for (const [id, rawMass] of Object.entries(obj.composition)) {
    const m = Math.max(0, rawMass);
    if (m <= 0) continue;
    const d = getDef(id, registry);
    totalMass += m;
    cpNum += m * d.heatCapacityJkgK;
    energyNum += m * d.energyMJkg;
    digestibleMass += m * d.digestibility;
    acidNum += m * d.acidityBias;
    if (d.osmoticFactor > 0) osmoticMass += m * d.osmoticFactor;

    if (id === "water") {
      waterMass += m;
      continue;
    }
    if (d.group === "fluid") continue;

    solidMass += m;
    const vol = m / d.densityKgM3;
    const tr = Math.max(0, Math.min(1, s.transformedByIngredient[id] ?? 0));
    const trStr = d.transformStrengthMult !== undefined ? 1 + (d.transformStrengthMult - 1) * tr : 1;
    const trHard = d.transformHardnessMult !== undefined ? 1 + (d.transformHardnessMult - 1) * tr : 1;
    // Only THIS ingredient loses plasticity when THIS ingredient transforms (e.g. firing clay)
    const untransformed = 1 - tr;

    solidVol += vol;
    voigtE += vol * d.stiffnessGPa;
    reussEInv += d.stiffnessGPa > 0 ? vol / d.stiffnessGPa : 0;
    condSolidNum += vol * d.conductivityWmK;
    alphaNum += vol * d.thermalExpansionPerK;
    compBase += vol * d.compStrengthMPa * trStr;
    tensBase += vol * d.tensStrengthMPa * trStr;
    bendBase += vol * d.bendStrengthMPa * trStr;
    britNum += vol * d.brittleness;
    plastNum += vol * d.wetPlasticity * untransformed;
    hardNum += vol * d.hardnessMohs * trHard;
    bondNum += vol * d.grainBonding;
    fibreNum += vol * d.fibreStrength;
    if (d.ignitionTempC !== null) igMin = igMin === null ? d.ignitionTempC : Math.min(igMin, d.ignitionTempC);
  }

  const sv = Math.max(1e-12, solidVol);
  const compRatio = Math.max(0, Math.min(0.95, s.compressionRatio));
  const effPorosity = Math.max(0.01, Math.min(0.95, s.porosity * (1 - compRatio * 0.85)));
  const totalVol = sv / Math.max(0.05, 1 - effPorosity);
  const poreVol = Math.max(1e-12, totalVol - sv);
  const waterVol = waterMass / 1000;
  const waterSat = Math.max(0, Math.min(1, waterVol / poreVol));

  // Water activity a_w: depressed by drying AND by dissolved salt/sugar concentration in water
  const soluteConc = waterMass > 1e-6 ? osmoticMass / waterMass : osmoticMass > 0 ? 10 : 0;
  const osmoticDepression = Math.min(0.88, soluteConc * 0.65);
  const waterActivity = Math.max(0, Math.min(1, waterSat * (1 - osmoticDepression)));

  const bulkDensity = totalMass / totalVol;
  const heatCapacity = totalMass > 0 ? cpNum / totalMass : 1005;
  const specSurfArea = totalMass > 0 ? s.surfaceAreaM2 / totalMass : 0;

  const eVoigt = voigtE / sv;
  const eReuss = reussEInv > 0 ? sv / reussEInv : 0;
  const stiffness = eReuss * (1 - s.fibreAlign) + eVoigt * s.fibreAlign;

  const fibreFrac = fibreNum / sv;
  const porFactor = Math.pow(Math.max(0.05, 1 - effPorosity), 1.6);
  const bondBoost = 0.75 + 0.5 * (bondNum / sv);
  const claySoften = 1 - (plastNum / sv) * waterSat * 0.88;

  // Compression loses strength from cracks; tension & bending benefit from fibre crack-bridging
  const crackLossComp = 1 - Math.max(0, Math.min(0.85, s.crackDamage * 0.75));
  const fibreBridge = Math.min(0.85, fibreFrac * (0.4 + s.fibreAlign * 0.6) * 8.0);
  const crackLossTens = 1 - Math.max(0, Math.min(0.85, s.crackDamage * 0.8 * (1 - fibreBridge)));
  // Aligned fibres also add composite pull-out toughness under tension beyond linear volume average
  const fibreBonusTens = 1 + fibreFrac * s.fibreAlign * 6.5;
  const fibreBonusBend = 1 + fibreFrac * s.fibreAlign * 3.5;

  const baseMult = porFactor * bondBoost * claySoften;
  const compStrength = (compBase / sv) * baseMult * crackLossComp;
  const tensStrength = (tensBase / sv) * baseMult * crackLossTens * fibreBonusTens;
  const bendStrength = (bendBase / sv) * baseMult * crackLossTens * fibreBonusBend;

  const plasticity = Math.max(0, Math.min(1, (plastNum / sv) * waterSat));
  const brittleness = Math.max(0, Math.min(1, (britNum / sv) * (1 - plasticity * 0.8)));
  const hardness = (hardNum / sv) * claySoften;

  const condSolid = condSolidNum / sv;
  const airFrac = effPorosity * (1 - waterSat);
  const waterFrac = effPorosity * waterSat;
  const solidFrac = 1 - effPorosity;
  const condEff = solidFrac * condSolid + waterFrac * 0.6 + airFrac * 0.026;
  const insulationR = (0.01 / Math.max(0.01, condEff)) * (1 - compRatio * 0.6);

  const moistureFrac = totalMass > 0 ? waterMass / totalMass : 0;
  const ignitionTempC = igMin === null ? null : igMin + moistureFrac * 240;

  let fractureMode: DerivedMaterialProps["fractureMode"] = "crumble";
  if (s.layeringStrength >= 0.45) fractureMode = "lamellar";
  else if (s.fibreAlign >= 0.45 && fibreFrac >= 0.15) fractureMode = "fibrous";
  else if (brittleness >= 0.7 && s.grainSizeMm <= 0.15 && effPorosity <= 0.08) fractureMode = "conchoidal";

  const acidityPh = Math.max(0, Math.min(14, s.acidityPh + (totalMass > 0 ? (acidNum / totalMass) * 2.0 : 0)));

  const props: DerivedMaterialProps = {
    totalMassKg: totalMass,
    solidMassKg: solidMass,
    waterMassKg: waterMass,
    digestibleMassFrac: totalMass > 0 ? digestibleMass / totalMass : 0,
    fibreFrac,
    bulkDensityKgM3: bulkDensity,
    heatCapacityJkgK: heatCapacity,
    specificSurfaceArea: specSurfArea,
    effectivePorosity: effPorosity,
    waterSaturation: waterSat,
    waterActivity,
    stiffnessGPa: stiffness,
    compStrengthMPa: compStrength,
    tensStrengthMPa: tensStrength,
    bendStrengthMPa: bendStrength,
    thermalExpansionPerK: alphaNum / sv,
    plasticity,
    brittleness,
    hardnessMohs: hardness,
    conductivityWmK: condEff,
    insulationR,
    ignitionTempC,
    energyMJkg: totalMass > 0 ? energyNum / totalMass : 0,
    fractureMode,
    acidityPh,
    osmoticSoluteMassKg: osmoticMass,
  };
  obj.cached = { version: obj.version, props };
  return props;
}

/**
 * Drying step depending on ambient temperature, relative humidity (0..1), wind speed (0..1),
 * and surface area. Fibres resist drying shrink-cracking (e.g. adobe / wattle-and-daub).
 */
export function stepDrying(
  obj: MaterialObject,
  ambientTempCOrOpts: number | DryingOptions,
  dtHoursArg = 1.0,
  registry: Readonly<Record<string, BaseIngredientDef>> = BASE_INGREDIENTS,
): number {
  const opts: DryingOptions =
    typeof ambientTempCOrOpts === "number"
      ? { ambientTempC: ambientTempCOrOpts, dtHours: dtHoursArg, relativeHumidity: 0.4, windSpeed: 0.2 }
      : ambientTempCOrOpts;
  const w = obj.composition["water"] ?? 0;
  if (w <= 0) return 0;

  const props = computeMaterialProps(obj, registry);
  const rh = Math.max(0, Math.min(1, opts.relativeHumidity ?? 0.4));
  const wind = Math.max(0, Math.min(1, opts.windSpeed ?? 0.2));
  const dryDrive = Math.max(0, 1 - rh);
  const tempFactor = Math.max(0.05, (opts.ambientTempC + 10) / 30);
  const windFactor = 0.5 + wind * 2.2;
  const areaFactor = 0.6 + props.specificSurfaceArea * 0.5;
  const rate = Math.min(1, 0.08 * dryDrive * tempFactor * windFactor * areaFactor * opts.dtHours);
  const steamOut = w * rate;
  obj.composition["water"] = Math.max(0, w - steamOut);

  // Shrink-cracking reduced dramatically by aligned fibres (adobe principle, §21)
  let shrinkCoef = 0;
  for (const [id, m] of Object.entries(obj.composition)) {
    if (m > 0 && id !== "water") {
      const tr = Math.max(0, Math.min(1, obj.structure.transformedByIngredient[id] ?? 0));
      shrinkCoef += (m / Math.max(1e-12, props.solidMassKg)) * getDef(id, registry).dryShrinkage * (1 - tr);
    }
  }
  const fibreResist = 1 / (1 + props.fibreFrac * (0.5 + obj.structure.fibreAlign * 1.5) * 28.0);
  const dryFrac = Math.min(1, steamOut / Math.max(1e-6, props.solidMassKg));
  obj.structure.crackDamage = Math.min(1, obj.structure.crackDamage + shrinkCoef * dryFrac * 2.5 * fibreResist);
  obj.version += 1;
  return steamOut;
}

/**
 * Thermal shock cracking: quenching or rapid heating induces internal stress proportional to
 * |ΔT| × E × α × brittleness / √k. Slow cooling generates negligible stress.
 */
export function applyThermalShock(
  obj: MaterialObject,
  newTempC: number,
  dtSeconds: number,
  registry: Readonly<Record<string, BaseIngredientDef>> = BASE_INGREDIENTS,
): number {
  const props = computeMaterialProps(obj, registry);
  const dT = Math.abs(newTempC - obj.structure.tempC);
  // Rapid quench (small dtSeconds) concentrates thermal gradient near the surface; slow cooling equilibrates
  const rateFactor = 1 / (1 + Math.max(0, dtSeconds) / 25);
  const kTerm = Math.max(0.4, Math.sqrt(props.conductivityWmK));
  // σ_th ≈ E (Pa) * α (1/K) * ΔT (K) converted to MPa
  const shockStressMPa = ((props.stiffnessGPa * 1e3) * props.thermalExpansionPerK * dT * rateFactor) / kTerm;
  const thresholdMPa = Math.max(1, props.tensStrengthMPa * 0.55);
  let damageAdded = 0;
  if (shockStressMPa > thresholdMPa && props.brittleness > 0.25) {
    damageAdded = Math.min(1, ((shockStressMPa - thresholdMPa) / thresholdMPa) * 0.35 * props.brittleness);
    obj.structure.crackDamage = Math.min(1, obj.structure.crackDamage + damageAdded);
  }
  obj.structure.tempC = newTempC;
  obj.version += 1;
  return damageAdded;
}

/**
 * Real heat-budget step with:
 *   - finite thermal mass (m·c_p) & conduction heating
 *   - latent heat of boiling (2.26 MJ/kg) consumed BEFORE temperature exceeds 100 °C
 *   - per-ingredient thermal transformations (`transformedByIngredient[id]`)
 *   - self-heating combustion drawing real stoichiometric O₂ from `airPool`
 *   - radiant heat output so adjacent fuels can ignite in a self-sustaining fire chain
 */
export function stepHeatBudget(
  obj: MaterialObject,
  heatInMJ: number,
  ambientTempC: number,
  airPool: AirPool,
  dtHours: number,
  registry: Readonly<Record<string, BaseIngredientDef>> = BASE_INGREDIENTS,
): HeatStepResult {
  const beforeMass = Object.values(obj.composition).reduce((s, v) => s + Math.max(0, v), 0);
  const props = computeMaterialProps(obj, registry);
  const heatCapMJ = Math.max(1e-6, (props.totalMassKg * props.heatCapacityJkgK) / 1e6);

  let steamOut = 0;
  let o2Consumed = 0;
  let smokeGasOut = 0;
  let smokeSootOut = 0;
  let ashOut = 0;
  let energyReleasedMJ = 0;
  const transformedDelta: Record<string, number> = {};

  // 1. Update temperature from heat input + boiling pin (2.26 MJ/kg), then Newton cooling (never below ambient)
  const preTemp = obj.structure.tempC + heatInMJ / heatCapMJ;
  let nextTemp = preTemp;
  const waterKg = obj.composition["water"] ?? 0;
  if (waterKg > 0 && nextTemp > 100) {
    const energyAbove100 = (nextTemp - 100) * heatCapMJ;
    const maxBoilEnergy = waterKg * LATENT_HEAT_VAP_MJ_KG;
    const usedForBoil = Math.min(energyAbove100, maxBoilEnergy);
    steamOut = usedForBoil / LATENT_HEAT_VAP_MJ_KG;
    obj.composition["water"] = Math.max(0, waterKg - steamOut);
    nextTemp = 100 + Math.max(0, energyAbove100 - usedForBoil) / heatCapMJ;
  }
  const coolK = 0.08 + Math.min(0.4, props.specificSurfaceArea * 0.05);
  obj.structure.tempC = ambientTempC + (nextTemp - ambientTempC) * Math.exp(-coolK * dtHours);

  // 2. Per-ingredient thermal transformations (only ingredients crossing THEIR OWN threshold transform)
  for (const [id, rawM] of Object.entries(obj.composition)) {
    if (rawM <= 0 || id === "water") continue;
    const d = getDef(id, registry);
    if (d.transformTempC === null) continue;
    const cur = obj.structure.transformedByIngredient[id] ?? 0;
    if (cur >= 1 || obj.structure.tempC < d.transformTempC) continue;
    const delta = Math.min(1 - cur, 0.55 * dtHours);
    obj.structure.transformedByIngredient[id] = cur + delta;
    transformedDelta[id] = delta;
  }

  // 3. Combustion gated by ignition temp, moisture, surface area, and available O₂ in airPool
  const remWater = obj.composition["water"] ?? 0;
  const availO2 = Math.max(0, airPool.o2Kg);
  if (availO2 > 1e-9) {
    const ssaFactor = Math.min(6.0, 0.35 + props.specificSurfaceArea * 0.45);
    const o2Ratio = Math.min(1, availO2 / Math.max(0.05, props.solidMassKg * 0.2));
    for (const [id, rawM] of Object.entries(obj.composition)) {
      if (rawM <= 0 || id === "water") continue;
      const d = getDef(id, registry);
      if (d.ignitionTempC === null || d.o2PerKgFuel <= 0) continue;
      const effIgn = d.ignitionTempC + (remWater / Math.max(1e-6, props.totalMassKg)) * 220;
      if (obj.structure.tempC < effIgn) continue;

      const wantedBurn = Math.min(rawM, rawM * Math.min(1, 0.24 * o2Ratio * ssaFactor * dtHours));
      const wantedFuel = wantedBurn * (1 - d.ashFraction);
      const maxFuelFromO2 = Math.max(0, airPool.o2Kg) / d.o2PerKgFuel;
      const actualFuel = Math.min(wantedFuel, maxFuelFromO2);
      if (actualFuel <= 1e-12) continue;

      const actualBurn = actualFuel / Math.max(1e-9, 1 - d.ashFraction);
      const ash = actualBurn - actualFuel;
      const o2Used = actualFuel * d.o2PerKgFuel;
      airPool.o2Kg = Math.max(0, airPool.o2Kg - o2Used);
      obj.composition[id] = Math.max(0, rawM - actualBurn);

      // Total oxidised volatile+O₂ mass conserves strictly: gas + soot === actualFuel + o2Used
      const completeFrac = 0.6 + 0.35 * o2Ratio;
      const totalVolatilePlusO2 = actualFuel + o2Used;
      smokeGasOut += totalVolatilePlusO2 * completeFrac;
      smokeSootOut += totalVolatilePlusO2 * (1 - completeFrac);
      ashOut += ash;
      o2Consumed += o2Used;
      energyReleasedMJ += actualFuel * completeFrac * d.energyMJkg;
    }
  }

  // Feed combustion heat back into the object itself (self-sustaining fire!) + radiate to neighbours.
  // TODO(§21): make selfFrac shape-dependent (enclosed pit retains higher share; open fire radiates more).
  let radiantHeatOutMJ = 0;
  if (energyReleasedMJ > 0) {
    const selfFrac = 0.45;
    obj.structure.tempC = Math.min(1100, obj.structure.tempC + (energyReleasedMJ * selfFrac) / heatCapMJ);
    radiantHeatOutMJ = energyReleasedMJ * (1 - selfFrac);
  }

  obj.version += 1;
  const afterMass = Object.values(obj.composition).reduce((s, v) => s + Math.max(0, v), 0);
  const accounted = afterMass + steamOut + smokeGasOut + smokeSootOut + ashOut;
  return {
    steamOutKg: steamOut,
    o2ConsumedKg: o2Consumed,
    smokeGasOutKg: smokeGasOut,
    smokeSootOutKg: smokeSootOut,
    ashOutKg: ashOut,
    energyReleasedMJ,
    radiantHeatOutMJ,
    transformedByIngredientDelta: transformedDelta,
    tempAfterC: obj.structure.tempC,
    burning: energyReleasedMJ > 1e-4,
    massDriftKg: Math.abs(accounted - (beforeMass + o2Consumed)),
  };
}

/**
 * General microbe / germ growth multiplier (0..1) governed by:
 *   - digestible food presence (zero growth on sterile mineral/salt/water!)
 *   - water activity a_w (depressed by drying, salt, AND sugar)
 *   - acidity pH
 *   - temperature °C
 */
export function computeMicrobeGrowthFactor(
  obj: MaterialObject,
  tempC?: number,
  registry: Readonly<Record<string, BaseIngredientDef>> = BASE_INGREDIENTS,
): number {
  const props = computeMaterialProps(obj, registry);
  // Must have something digestible to eat
  if (props.digestibleMassFrac <= 0.01) return 0;
  const foodFactor = Math.min(1, props.digestibleMassFrac / 0.2);

  const t = tempC ?? obj.structure.tempC;
  const awFactor = props.waterActivity <= 0.55 ? 0 : Math.min(1, (props.waterActivity - 0.55) / 0.38);

  const ph = props.acidityPh;
  const phFactor =
    ph >= 5.5 && ph <= 8.0
      ? 1
      : ph < 4.0 || ph > 10.0
        ? 0.02
        : ph < 5.5
          ? 0.02 + 0.98 * ((ph - 4.0) / 1.5)
          : 0.02 + 0.98 * ((10.0 - ph) / 2.0);

  let tFactor = 0;
  if (t > 0 && t < 68) {
    if (t < 25) tFactor = t / 25;
    else if (t <= 38) tFactor = 1;
    else tFactor = Math.max(0, (68 - t) / 30);
  }

  return Math.max(0, Math.min(1, foodFactor * awFactor * phFactor * tFactor));
}

/** Solution / soaking step conserving mass to < 1e-9. */
export function stepLeaching(
  obj: MaterialObject,
  solventStrength: number,
  tempC: number,
  dtHours: number,
  registry: Readonly<Record<string, BaseIngredientDef>> = BASE_INGREDIENTS,
): { leachedByIngredient: Record<string, number>; totalLeachedKg: number; massDriftKg: number } {
  const beforeMass = Object.values(obj.composition).reduce((s, v) => s + Math.max(0, v), 0);
  const props = computeMaterialProps(obj, registry);
  const leached: Record<string, number> = {};
  let total = 0;
  const tempMult = Math.max(0.2, 0.5 + tempC / 50);
  const areaMult = Math.min(4.0, 0.4 + props.specificSurfaceArea * 0.4);

  for (const [id, rawM] of Object.entries(obj.composition)) {
    if (rawM <= 0 || id === "water") continue;
    const d = getDef(id, registry);
    if (d.solubility <= 0.01) continue;
    const tr = Math.max(0, Math.min(1, obj.structure.transformedByIngredient[id] ?? 0));
    const trSol = d.transformSolubilityMult !== undefined ? 1 + (d.transformSolubilityMult - 1) * tr : 1;
    const frac = Math.min(1, d.solubility * trSol * Math.max(0, solventStrength) * tempMult * areaMult * 0.25 * dtHours);
    const amt = rawM * frac;
    obj.composition[id] = rawM - amt;
    leached[id] = amt;
    total += amt;
  }

  obj.version += 1;
  const afterMass = Object.values(obj.composition).reduce((s, v) => s + Math.max(0, v), 0);
  return { leachedByIngredient: leached, totalLeachedKg: total, massDriftKg: Math.abs(afterMass + total - beforeMass) };
}
