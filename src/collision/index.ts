export type Preset = "ambient" | "energetic" | "cryogenic";

const PRESSURE = 101325;
const BOILING_K = 77.36;
const N2_MOLAR_MASS = 0.0280134;
const C_MOLAR_MASS = 0.012011;
const GAS_CONSTANT = 8.314462618;
const N2_CP = 1040;
const C_CP = 710;
const N2_LATENT = 5580 / N2_MOLAR_MASS;
const MAX_TEMPERATURE = 400;

export interface CollisionInput {
  preset: Preset;
  velocity: number;
  angle: number;
  contactArea: number;
}

export function presetInput(preset: Preset): CollisionInput {
  return {
    preset,
    velocity: preset === "energetic" ? 5000 : preset === "cryogenic" ? 1000 : 0,
    angle: 0,
    contactArea: 0.01,
  };
}

function nitrogenState(preset: Preset, heat: number) {
  const liquid = preset === "cryogenic";
  const gasMass = liquid ? Math.min(1, heat / N2_LATENT) : 1;
  const sensibleHeat = liquid ? Math.max(0, heat - N2_LATENT) : heat;
  const temperature = (liquid ? BOILING_K : 298.15) + sensibleHeat / N2_CP;
  if (temperature > MAX_TEMPERATURE) {
    return { temperatureK: null, liquidKg: null, gasKg: null, densityKgM3: null, phase: "unresolved" };
  }
  const phase = gasMass === 0 ? "liquid" : gasMass === 1 ? "gas" : "liquid + gas";
  const density = gasMass === 0 ? 807 : gasMass === 1
    ? PRESSURE * N2_MOLAR_MASS / (GAS_CONSTANT * temperature)
    : null;
  return { temperatureK: temperature, liquidKg: 1 - gasMass, gasKg: gasMass, densityKgM3: density, phase };
}

export function runCollision(input: CollisionInput) {
  if (!["ambient", "energetic", "cryogenic"].includes(input.preset) ||
      !Number.isFinite(input.velocity) || input.velocity < 0 || input.velocity > 10000 ||
      !Number.isFinite(input.angle) || input.angle < 0 || input.angle > 90 ||
      !Number.isFinite(input.contactArea) || input.contactArea <= 0 || input.contactArea > 0.1) {
    throw new RangeError("Inputs must be within the displayed bounds.");
  }

  // Two 1 kg specimens; x is the contact normal and nitrogen is initially stationary.
  const relativeEnergy = 0.25 * input.velocity ** 2;
  const centerOfMassEnergy = 0.25 * input.velocity ** 2;
  const radians = input.angle * Math.PI / 180;
  const momentum = [input.velocity * Math.cos(radians), input.velocity * Math.sin(radians), 0];
  const heat = relativeEnergy * 0.5;
  const deformation = relativeEnergy * 0.3;
  const ejecta = relativeEnergy - heat - deformation;
  const carbonHeat = heat / 2;
  const nitrogenHeat = heat - carbonHeat;
  const carbonTemperature = 298.15 + carbonHeat / C_CP;
  const nitrogen = nitrogenState(input.preset, nitrogenHeat);
  const carbon = {
    massKg: 1,
    phase: carbonTemperature <= MAX_TEMPERATURE ? "solid (graphite)" : "unresolved",
    temperatureK: carbonTemperature <= MAX_TEMPERATURE ? carbonTemperature : null,
    densityKgM3: carbonTemperature <= MAX_TEMPERATURE ? 2260 : null,
  };
  const initialNitrogen = nitrogenState(input.preset, 0);
  const speciesMoles = { carbon: 1 / C_MOLAR_MASS, nitrogenMolecules: 1 / N2_MOLAR_MASS };
  const elementalMoles = { C: speciesMoles.carbon, N: 2 * speciesMoles.nitrogenMolecules };
  const nitrogenVolume = (state: typeof nitrogen): number | null => {
    if (state.liquidKg === null || state.gasKg === null || state.temperatureK === null) return null;
    return state.liquidKg / 807 + state.gasKg * GAS_CONSTANT * state.temperatureK / (N2_MOLAR_MASS * PRESSURE);
  };
  const initialVolume = nitrogenVolume(initialNitrogen);
  const finalVolume = nitrogenVolume(nitrogen);
  const boundaryWork = initialVolume === null || finalVolume === null
    ? null : PRESSURE * (finalVolume - initialVolume);
  const shockSupported = input.velocity === 0;
  return {
    version: 1,
    input: { ...input },
    assumptions: {
      pressurePa: PRESSURE,
      pressureMeaning: "Initial and illustrative post-contact ambient pressure; shock pressure is not calculated.",
      contact: "Prescribed contact area and angle (0° head-on); no contact mechanics or geometry solved.",
      partition: "Illustrative, uncalibrated fractions of relative kinetic energy: 50% heat, 30% deformation, 20% ejecta reservoir.",
      mixing: "Pooled elemental inventory only; specimens remain distinct and no heat exchange, diffusion, ejecta mass or trajectories are solved.",
      heatModel: "Equal heat shares; independent constant-pressure enthalpy increments, not an equilibrated mixture. Above 400 K phase and temperature are unresolved.",
      momentum: "The x axis is the contact normal; total momentum and center-of-mass motion are retained as a bookkeeping constraint. Individual final velocities are not solved.",
    },
    initial: {
      carbon: { massKg: 1, phase: "solid (graphite)", temperatureK: 298.15, densityKgM3: 2260, heatCapacityJPerKgK: C_CP },
      nitrogen: { massKg: 1, ...initialNitrogen, gasHeatCapacityJPerKgK: N2_CP, liquidHeatCapacityJPerKgK: 2040 },
      pressurePa: PRESSURE,
      speciesMoles,
      elementalMoles,
    },
    contact: {
      areaM2: input.contactArea,
      velocityMPerS: input.velocity,
      angleDegreesFromNormal: input.angle,
      reducedMassKg: 0.5,
      relativeKineticEnergyJ: relativeEnergy,
      shock: shockSupported ? "No impact shock at zero velocity." : "Unsupported: no shock equation of state or pressure/temperature calculation.",
    },
    final: { carbon, nitrogen, speciesMoles, elementalMoles, totalMassKg: 2 },
    chemistry: {
      status: "unresolved chemistry/no supported reaction",
      rate: null,
      rateUnits: "mol/s",
      explanation: "No validated direct C(s) + N2 mechanism or rate is implemented; reactant elemental inventories are retained, not converted into products.",
    },
    ledger: {
      initialLabKineticJ: centerOfMassEnergy + relativeEnergy,
      centerOfMassKineticJ: centerOfMassEnergy,
      heatEnthalpyJ: heat,
      carbonHeatJ: carbonHeat,
      nitrogenHeatJ: nitrogenHeat,
      internalEnergyIncreaseJ: boundaryWork === null ? null : heat - boundaryWork,
      boundaryWorkJ: boundaryWork,
      unresolvedHeatReservoirJ: boundaryWork === null ? heat : 0,
      deformationReservoirJ: deformation,
      ejectaReservoirJ: ejecta,
      accountedJ: centerOfMassEnergy + heat + deformation + ejecta,
      momentumBeforeKgMPerS: [...momentum],
      momentumAfterKgMPerS: [...momentum],
    },
  };
}
