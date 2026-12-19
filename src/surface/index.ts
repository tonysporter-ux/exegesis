import { createRng, type Seed } from "@core/rng";

export type BoundaryMode = "closed" | "reservoir";

export interface SurfaceParameters {
  readonly resolution: number;
  readonly cellSizeM: number;
  readonly dtSeconds: number;
  readonly diffusionAM2PerS: number;
  readonly diffusionBM2PerS: number;
  readonly substrateDissolutionPerS: number;
  readonly precipitationM2PerMolS: number;
  readonly depositDissolutionPerS: number;
  readonly molarMassAKgPerMol: number;
  readonly molarMassBKgPerMol: number;
  readonly substrateDensityKgPerM3: number;
  readonly depositDensityKgPerM3: number;
  readonly substratePorosity: number;
  readonly depositPorosity: number;
  readonly boundaryMode: BoundaryMode;
  readonly boundaryAMolPerM2: number;
  readonly boundaryBMolPerM2: number;
}

export interface SurfaceSimulation extends SurfaceParameters {
  readonly seed: Seed;
  tick: number;
  mobileA: Float64Array;
  mobileB: Float64Array;
  substrateA: Float64Array;
  depositAB: Float64Array;
  moisture: Float64Array;
  temperatureK: Float64Array;
  topographyM: Float64Array;
  porosity: Float64Array;
  readonly initialAInventoryMol: number;
  readonly initialBInventoryMol: number;
  externalAInventoryMol: number;
  externalBInventoryMol: number;
}

export interface SurfaceDiagnostics {
  readonly mobileAMol: number;
  readonly mobileBMol: number;
  readonly substrateAMol: number;
  readonly depositABMol: number;
  readonly inventoryAMol: number;
  readonly expectedAInventoryMol: number;
  readonly aBalanceErrorMol: number;
  readonly inventoryBMol: number;
  readonly expectedBInventoryMol: number;
  readonly bBalanceErrorMol: number;
  readonly totalMassKg: number;
  readonly averageHeightM: number;
  readonly reliefM: number;
  readonly averagePorosity: number;
}

export const DEFAULT_SURFACE_PARAMETERS: SurfaceParameters = {
  resolution: 32,
  cellSizeM: 0.01,
  dtSeconds: 1,
  diffusionAM2PerS: 1e-6,
  diffusionBM2PerS: 6e-7,
  substrateDissolutionPerS: 0.005,
  precipitationM2PerMolS: 0.05,
  depositDissolutionPerS: 0.001,
  molarMassAKgPerMol: 0.055845,
  molarMassBKgPerMol: 0.015999,
  substrateDensityKgPerM3: 7870,
  depositDensityKgPerM3: 5700,
  substratePorosity: 0.08,
  depositPorosity: 0.3,
  boundaryMode: "closed",
  boundaryAMolPerM2: 1,
  boundaryBMolPerM2: 0.7,
};

const MAX_RESOLUTION = 128;
const MAX_TEMPERATURE_K = 400;
const Q10 = 2;
const Q10_INTERVAL_K = 20;
const MAX_REACTION_FRACTION_PER_STEP = 0.2;

function assertParameters(parameters: SurfaceParameters): void {
  const positive = [
    parameters.cellSizeM,
    parameters.dtSeconds,
    parameters.molarMassAKgPerMol,
    parameters.molarMassBKgPerMol,
    parameters.substrateDensityKgPerM3,
    parameters.depositDensityKgPerM3,
  ];
  const nonNegative = [
    parameters.diffusionAM2PerS,
    parameters.diffusionBM2PerS,
    parameters.substrateDissolutionPerS,
    parameters.precipitationM2PerMolS,
    parameters.depositDissolutionPerS,
    parameters.boundaryAMolPerM2,
    parameters.boundaryBMolPerM2,
  ];
  if (!Number.isInteger(parameters.resolution) || parameters.resolution < 3 || parameters.resolution > MAX_RESOLUTION ||
      positive.some((value) => !Number.isFinite(value) || value <= 0) ||
      nonNegative.some((value) => !Number.isFinite(value) || value < 0) ||
      !Number.isFinite(parameters.substratePorosity) || parameters.substratePorosity < 0 || parameters.substratePorosity >= 1 ||
      !Number.isFinite(parameters.depositPorosity) || parameters.depositPorosity < 0 || parameters.depositPorosity >= 1 ||
      !["closed", "reservoir"].includes(parameters.boundaryMode)) {
    throw new RangeError("Surface parameters are outside their valid ranges.");
  }
  const maxDiffusion = Math.max(parameters.diffusionAM2PerS, parameters.diffusionBM2PerS);
  if (parameters.dtSeconds * maxDiffusion / parameters.cellSizeM ** 2 > 0.25) {
    throw new RangeError("Explicit 2D diffusion requires dt × max(D) / cellSize² ≤ 0.25.");
  }
  const maxThermalFactor = Q10 ** ((MAX_TEMPERATURE_K - 298.15) / Q10_INTERVAL_K);
  if (parameters.dtSeconds * maxThermalFactor *
      Math.max(parameters.substrateDissolutionPerS, parameters.depositDissolutionPerS) > MAX_REACTION_FRACTION_PER_STEP) {
    throw new RangeError("Dissolution timestep must limit each first-order reaction to 20% per step at 400 K.");
  }
}

function sum(values: Float64Array): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

function updateGeometry(simulation: SurfaceSimulation): void {
  const {
    substrateA, depositAB, topographyM, porosity,
    molarMassAKgPerMol, molarMassBKgPerMol,
    substrateDensityKgPerM3, depositDensityKgPerM3,
    substratePorosity, depositPorosity,
  } = simulation;
  for (let i = 0; i < topographyM.length; i++) {
    const substrateVolume = (substrateA[i] ?? 0) * molarMassAKgPerMol / substrateDensityKgPerM3;
    const depositVolume = (depositAB[i] ?? 0) * (molarMassAKgPerMol + molarMassBKgPerMol) / depositDensityKgPerM3;
    const substrateBulk = substrateVolume / (1 - substratePorosity);
    const depositBulk = depositVolume / (1 - depositPorosity);
    const bulkVolume = substrateBulk + depositBulk;
    topographyM[i] = bulkVolume;
    porosity[i] = bulkVolume === 0 ? 0 : 1 - (substrateVolume + depositVolume) / bulkVolume;
  }
}

export function createSurfaceSimulation(
  seed: Seed,
  overrides: Partial<SurfaceParameters> = {},
): SurfaceSimulation {
  const parameters = { ...DEFAULT_SURFACE_PARAMETERS, ...overrides };
  assertParameters(parameters);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError("Seed must be an unsigned 32-bit integer.");
  }
  const size = parameters.resolution ** 2;
  const rng = createRng(seed).child("reactive-surface-initial-conditions");
  const mobileA = new Float64Array(size);
  const mobileB = new Float64Array(size);
  const substrateA = new Float64Array(size);
  const depositAB = new Float64Array(size);
  const moisture = new Float64Array(size);
  const temperatureK = new Float64Array(size);
  const topographyM = new Float64Array(size);
  const porosity = new Float64Array(size);
  for (let y = 0; y < parameters.resolution; y++) {
    for (let x = 0; x < parameters.resolution; x++) {
      const i = y * parameters.resolution + x;
      substrateA[i] = 100;
      mobileA[i] = 0.2 + rng.next() * 0.1;
      mobileB[i] = 0.5 + rng.next() * 0.1;
      const distanceFromCenter = Math.hypot(x - (parameters.resolution - 1) / 2, y - (parameters.resolution - 1) / 2);
      depositAB[i] = distanceFromCenter < 2 ? 0.1 : 0;
      moisture[i] = Math.max(0, Math.min(1, 0.2 + 0.65 * (1 - y / (parameters.resolution - 1)) + (rng.next() - 0.5) * 0.1));
      temperatureK[i] = 288 + 20 * x / (parameters.resolution - 1);
    }
  }
  const area = parameters.cellSizeM ** 2;
  const simulation: SurfaceSimulation = {
    ...parameters,
    seed,
    tick: 0,
    mobileA,
    mobileB,
    substrateA,
    depositAB,
    moisture,
    temperatureK,
    topographyM,
    porosity,
    initialAInventoryMol: (sum(mobileA) + sum(substrateA) + sum(depositAB)) * area,
    initialBInventoryMol: (sum(mobileB) + sum(depositAB)) * area,
    externalAInventoryMol: 0,
    externalBInventoryMol: 0,
  };
  updateGeometry(simulation);
  return simulation;
}

function diffuse(
  simulation: SurfaceSimulation,
  source: Float64Array,
  coefficient: number,
  reservoir: number,
): { values: Float64Array; exchangeMol: number } {
  const { resolution, cellSizeM, dtSeconds } = simulation;
  const next = new Float64Array(source.length);
  const ratio = coefficient * dtSeconds / cellSizeM ** 2;
  let before = 0;
  let after = 0;
  for (let y = 0; y < resolution; y++) {
    for (let x = 0; x < resolution; x++) {
      const i = y * resolution + x;
      const center = source[i] ?? 0;
      const left = x > 0 ? source[i - 1] ?? center : simulation.boundaryMode === "closed" ? center : reservoir;
      const right = x < resolution - 1 ? source[i + 1] ?? center : simulation.boundaryMode === "closed" ? center : reservoir;
      const up = y > 0 ? source[i - resolution] ?? center : simulation.boundaryMode === "closed" ? center : reservoir;
      const down = y < resolution - 1 ? source[i + resolution] ?? center : simulation.boundaryMode === "closed" ? center : reservoir;
      const value = center + ratio * (left + right + up + down - 4 * center);
      next[i] = Math.max(0, value);
      before += center;
      after += next[i] ?? 0;
    }
  }
  return { values: next, exchangeMol: (after - before) * cellSizeM ** 2 };
}

export function setSurfaceEnvironment(
  simulation: SurfaceSimulation,
  x: number,
  y: number,
  values: { moisture?: number; temperatureK?: number },
): void {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 ||
      x >= simulation.resolution || y >= simulation.resolution ||
      (values.moisture !== undefined && (!Number.isFinite(values.moisture) || values.moisture < 0 || values.moisture > 1)) ||
      (values.temperatureK !== undefined && (!Number.isFinite(values.temperatureK) || values.temperatureK < 200 || values.temperatureK > MAX_TEMPERATURE_K))) {
    throw new RangeError("Surface environment values are outside their valid ranges.");
  }
  const i = y * simulation.resolution + x;
  if (values.moisture !== undefined) simulation.moisture[i] = values.moisture;
  if (values.temperatureK !== undefined) simulation.temperatureK[i] = values.temperatureK;
}

export function stepSurface(simulation: SurfaceSimulation): void {
  const diffusedA = diffuse(
    simulation, simulation.mobileA, simulation.diffusionAM2PerS,
    simulation.boundaryMode === "reservoir" ? simulation.boundaryAMolPerM2 : 0,
  );
  const diffusedB = diffuse(
    simulation, simulation.mobileB, simulation.diffusionBM2PerS,
    simulation.boundaryMode === "reservoir" ? simulation.boundaryBMolPerM2 : 0,
  );
  simulation.mobileA = diffusedA.values;
  simulation.mobileB = diffusedB.values;
  simulation.externalAInventoryMol += diffusedA.exchangeMol;
  simulation.externalBInventoryMol += diffusedB.exchangeMol;

  const thermalFactorLimit = Q10 ** ((MAX_TEMPERATURE_K - 298.15) / Q10_INTERVAL_K);
  for (let i = 0; i < simulation.mobileA.length; i++) {
    const moisture = simulation.moisture[i] ?? 0;
    const temperatureFactor = Math.min(
      thermalFactorLimit,
      Q10 ** (((simulation.temperatureK[i] ?? 298.15) - 298.15) / Q10_INTERVAL_K),
    );
    const dissolvedFromSubstrate = Math.min(
      simulation.substrateA[i] ?? 0,
      (simulation.substrateA[i] ?? 0) * simulation.substrateDissolutionPerS * moisture * temperatureFactor * simulation.dtSeconds,
    );
    simulation.substrateA[i] = (simulation.substrateA[i] ?? 0) - dissolvedFromSubstrate;
    simulation.mobileA[i] = (simulation.mobileA[i] ?? 0) + dissolvedFromSubstrate;

    const formationRate = simulation.precipitationM2PerMolS *
      (simulation.mobileA[i] ?? 0) * (simulation.mobileB[i] ?? 0) *
      moisture * temperatureFactor * simulation.dtSeconds;
    const formation = Math.min(
      formationRate,
      MAX_REACTION_FRACTION_PER_STEP * (simulation.mobileA[i] ?? 0),
      MAX_REACTION_FRACTION_PER_STEP * (simulation.mobileB[i] ?? 0),
    );
    const dissolutionRate = simulation.depositDissolutionPerS *
      (simulation.depositAB[i] ?? 0) * moisture * temperatureFactor * simulation.dtSeconds;
    const dissolution = Math.min(dissolutionRate, MAX_REACTION_FRACTION_PER_STEP * (simulation.depositAB[i] ?? 0));
    const net = formation - dissolution;
    if (net >= 0) {
      const deposited = Math.min(net, simulation.mobileA[i] ?? 0, simulation.mobileB[i] ?? 0);
      simulation.mobileA[i] = (simulation.mobileA[i] ?? 0) - deposited;
      simulation.mobileB[i] = (simulation.mobileB[i] ?? 0) - deposited;
      simulation.depositAB[i] = (simulation.depositAB[i] ?? 0) + deposited;
    } else {
      const dissolved = Math.min(-net, simulation.depositAB[i] ?? 0);
      simulation.depositAB[i] = (simulation.depositAB[i] ?? 0) - dissolved;
      simulation.mobileA[i] = (simulation.mobileA[i] ?? 0) + dissolved;
      simulation.mobileB[i] = (simulation.mobileB[i] ?? 0) + dissolved;
    }
  }
  simulation.tick++;
  updateGeometry(simulation);
}

export function surfaceDiagnostics(simulation: SurfaceSimulation): SurfaceDiagnostics {
  const area = simulation.cellSizeM ** 2;
  const inventoryA = (sum(simulation.mobileA) + sum(simulation.substrateA) + sum(simulation.depositAB)) * area;
  const inventoryB = (sum(simulation.mobileB) + sum(simulation.depositAB)) * area;
  const averageHeight = sum(simulation.topographyM) / simulation.topographyM.length;
  const averagePorosity = sum(simulation.porosity) / simulation.porosity.length;
  let minHeight = Number.POSITIVE_INFINITY;
  let maxHeight = Number.NEGATIVE_INFINITY;
  for (const height of simulation.topographyM) {
    minHeight = Math.min(minHeight, height);
    maxHeight = Math.max(maxHeight, height);
  }
  const totalMassKg =
    (sum(simulation.mobileA) + sum(simulation.substrateA) + sum(simulation.depositAB)) *
      area * simulation.molarMassAKgPerMol +
    (sum(simulation.mobileB) + sum(simulation.depositAB)) *
      area * simulation.molarMassBKgPerMol;
  return {
    mobileAMol: sum(simulation.mobileA) * area,
    mobileBMol: sum(simulation.mobileB) * area,
    substrateAMol: sum(simulation.substrateA) * area,
    depositABMol: sum(simulation.depositAB) * area,
    inventoryAMol: inventoryA,
    expectedAInventoryMol: simulation.initialAInventoryMol + simulation.externalAInventoryMol,
    aBalanceErrorMol: inventoryA - simulation.initialAInventoryMol - simulation.externalAInventoryMol,
    inventoryBMol: inventoryB,
    expectedBInventoryMol: simulation.initialBInventoryMol + simulation.externalBInventoryMol,
    bBalanceErrorMol: inventoryB - simulation.initialBInventoryMol - simulation.externalBInventoryMol,
    totalMassKg,
    averageHeightM: averageHeight,
    reliefM: maxHeight - minHeight,
    averagePorosity,
  };
}
