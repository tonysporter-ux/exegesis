import {
  createSurfaceSimulation,
  setSurfaceEnvironment,
  stepSurface,
  surfaceDiagnostics,
  type SurfaceSimulation,
} from "./index";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");

app.innerHTML = `
  <main>
    <header>
      <h1>Reactive surface field</h1>
      <p>Deterministic mesoscopic material rules · not a molecular or experimentally calibrated chemistry model</p>
    </header>
    <div class="layout">
      <section class="view" aria-label="Reactive surface grid">
        <canvas class="surface-grid" aria-label="Surface grid colored by calculated deposit and height"></canvas>
        <p class="hint">Click a cell to set its moisture and temperature. Color and relief are derived from material inventories, not named texture patterns.</p>
      </section>
      <aside>
        <section>
          <h2>Controls</h2>
          <div class="buttons">
            <button id="play" type="button">Play</button>
            <button id="step" type="button">Single step</button>
          </div>
          <label for="seed">Seed (0–4294967295)</label>
          <div class="seed-row">
            <input id="seed" type="number" min="0" max="4294967295" step="1" value="12345">
            <button id="reset" type="button">Reset</button>
          </div>
          <label for="boundary">Boundary condition</label>
          <select id="boundary">
            <option value="closed">Closed / no flux</option>
            <option value="reservoir">Fixed component A/B reservoir</option>
          </select>
          <label for="moisture">Selected-cell moisture <span id="moisture-value"></span></label>
          <input id="moisture" type="range" min="0" max="1" step="0.05" value="0.5">
          <label for="temperature">Selected-cell temperature (K) <span id="temperature-value"></span></label>
          <input id="temperature" type="range" min="200" max="400" step="1" value="298">
          <p id="error" class="error" role="status"></p>
        </section>
        <section>
          <h2>Inventories and geometry</h2>
          <dl id="diagnostics"></dl>
        </section>
        <section>
          <h2>Simulation rules</h2>
          <p class="hint">Component A in the solid substrate can dissolve into mobile A. Mobile A + B precipitate as solid AB; AB can dissolve back into A + B. These transfers conserve A and B. Diffusion is explicit and conservative at closed boundaries. Moisture scales all reactions; temperature applies a stated Q10 rule.</p>
          <p class="hint">A/B are abstract component inventories, not named species or a claim about a real reaction. Rates, density, molar mass, porosity and Q10 are stylized rules, not measured predictions. Thermal energy, fluid mechanics and reaction enthalpy are not modeled.</p>
        </section>
        <section>
          <h2>Snapshot</h2>
          <button id="export" type="button">Export field and ledger</button>
          <p class="hint">Resolution is 48×48; one bounded step is computed per simulation interval. Stepping is paused by default.</p>
        </section>
      </aside>
    </div>
  </main>
`;

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element: ${selector}`);
  return found;
}

const canvas = element<HTMLCanvasElement>("canvas");
const context = canvas.getContext("2d");
if (!context) throw new Error("Canvas is not supported");
const ctx = context;
const seedInput = element<HTMLInputElement>("#seed");
const boundaryInput = element<HTMLSelectElement>("#boundary");
const moistureInput = element<HTMLInputElement>("#moisture");
const temperatureInput = element<HTMLInputElement>("#temperature");
const playButton = element<HTMLButtonElement>("#play");
const diagnostics = element<HTMLDListElement>("#diagnostics");
const error = element<HTMLParagraphElement>("#error");
const moistureValue = element<HTMLSpanElement>("#moisture-value");
const temperatureValue = element<HTMLSpanElement>("#temperature-value");

const RESOLUTION = 48;
let simulation: SurfaceSimulation;
let running = false;
let selectedCell = { x: 0, y: 0 };
let width = 1;
let height = 1;
let lastStep = 0;
let animationScheduled = false;

function applyEnvironment(): void {
  setSurfaceEnvironment(simulation, selectedCell.x, selectedCell.y, {
    moisture: Number(moistureInput.value),
    temperatureK: Number(temperatureInput.value),
  });
  render();
}

function render(): void {
  const { resolution, depositAB, topographyM, porosity } = simulation;
  const cellWidth = width / resolution;
  const cellHeight = height / resolution;
  ctx.clearRect(0, 0, width, height);
  for (let y = 0; y < resolution; y++) {
    for (let x = 0; x < resolution; x++) {
      const i = y * resolution + x;
      const deposit = depositAB[i] ?? 0;
      const heightSignal = Math.max(0, Math.min(1, (topographyM[i] ?? 0) * 10000));
      const depositSignal = Math.max(0, Math.min(1, deposit / 2));
      const voidSignal = porosity[i] ?? 0;
      const red = Math.round(30 + 100 * heightSignal + 70 * depositSignal);
      const green = Math.round(55 + 90 * (1 - voidSignal) + 60 * depositSignal);
      const blue = Math.round(75 + 120 * voidSignal + 60 * heightSignal);
      ctx.fillStyle = `rgb(${red}, ${green}, ${blue})`;
      ctx.fillRect(x * cellWidth, y * cellHeight, Math.ceil(cellWidth), Math.ceil(cellHeight));
    }
  }
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.strokeRect(selectedCell.x * cellWidth, selectedCell.y * cellHeight, cellWidth, cellHeight);

  const d = surfaceDiagnostics(simulation);
  const format = (value: number) => value.toExponential(3);
  diagnostics.innerHTML = `
    <dt>Tick</dt><dd>${simulation.tick}</dd>
    <dt>Mobile A / mobile B</dt><dd>${format(d.mobileAMol)} / ${format(d.mobileBMol)} mol</dd>
    <dt>Substrate A / solid AB</dt><dd>${format(d.substrateAMol)} / ${format(d.depositABMol)} mol</dd>
    <dt>Component A inventory / balance error</dt><dd>${format(d.inventoryAMol)} / ${format(d.aBalanceErrorMol)} mol</dd>
    <dt>Component B inventory / balance error</dt><dd>${format(d.inventoryBMol)} / ${format(d.bBalanceErrorMol)} mol</dd>
    <dt>Total material mass</dt><dd>${format(d.totalMassKg)} kg</dd>
    <dt>Mean topography / relief</dt><dd>${format(d.averageHeightM)} m / ${format(d.reliefM)} m</dd>
    <dt>Mean porosity</dt><dd>${d.averagePorosity.toFixed(4)}</dd>
    <dt>Boundary exchange A / B</dt><dd>${format(simulation.externalAInventoryMol)} / ${format(simulation.externalBInventoryMol)} mol</dd>
  `;
  moistureValue.textContent = Number(moistureInput.value).toFixed(2);
  temperatureValue.textContent = `${temperatureInput.value} K`;
}

function resize(): void {
  const bounds = canvas.getBoundingClientRect();
  width = bounds.width;
  height = bounds.height;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  render();
}

function reset(): void {
  const seed = Number(seedInput.value);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    error.textContent = "Enter an unsigned 32-bit integer seed.";
    return;
  }
  running = false;
  playButton.textContent = "Play";
  try {
    simulation = createSurfaceSimulation(seed, {
      resolution: RESOLUTION,
      boundaryMode: boundaryInput.value === "reservoir" ? "reservoir" : "closed",
    });
    error.textContent = "";
    render();
  } catch (reason) {
    error.textContent = reason instanceof Error ? reason.message : "Unable to initialize the surface.";
  }
}

playButton.addEventListener("click", () => {
  running = !running;
  playButton.textContent = running ? "Pause" : "Play";
  if (running && !animationScheduled) {
    animationScheduled = true;
    requestAnimationFrame(animate);
  }
});
element<HTMLButtonElement>("#step").addEventListener("click", () => {
  running = false;
  playButton.textContent = "Play";
  stepSurface(simulation);
  render();
});
element<HTMLButtonElement>("#reset").addEventListener("click", reset);
boundaryInput.addEventListener("change", reset);
moistureInput.addEventListener("input", applyEnvironment);
temperatureInput.addEventListener("input", applyEnvironment);
canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  selectedCell = {
    x: Math.max(0, Math.min(RESOLUTION - 1, Math.floor((event.clientX - bounds.left) / bounds.width * RESOLUTION))),
    y: Math.max(0, Math.min(RESOLUTION - 1, Math.floor((event.clientY - bounds.top) / bounds.height * RESOLUTION))),
  };
  moistureInput.value = String(simulation.moisture[selectedCell.y * RESOLUTION + selectedCell.x] ?? 0);
  temperatureInput.value = String(Math.round(simulation.temperatureK[selectedCell.y * RESOLUTION + selectedCell.x] ?? 298));
  render();
});
element<HTMLButtonElement>("#export").addEventListener("click", () => {
  const arrays = {
    mobileA: Array.from(simulation.mobileA),
    mobileB: Array.from(simulation.mobileB),
    substrateA: Array.from(simulation.substrateA),
    depositAB: Array.from(simulation.depositAB),
    moisture: Array.from(simulation.moisture),
    temperatureK: Array.from(simulation.temperatureK),
    topographyM: Array.from(simulation.topographyM),
    porosity: Array.from(simulation.porosity),
  };
  const snapshot = {
    version: 1,
    model: "stylized mesoscopic reactive surface",
    seed: simulation.seed,
    tick: simulation.tick,
    parameters: {
      resolution: simulation.resolution,
      cellSizeM: simulation.cellSizeM,
      dtSeconds: simulation.dtSeconds,
      diffusionAM2PerS: simulation.diffusionAM2PerS,
      diffusionBM2PerS: simulation.diffusionBM2PerS,
      substrateDissolutionPerS: simulation.substrateDissolutionPerS,
      precipitationM2PerMolS: simulation.precipitationM2PerMolS,
      depositDissolutionPerS: simulation.depositDissolutionPerS,
      molarMassAKgPerMol: simulation.molarMassAKgPerMol,
      molarMassBKgPerMol: simulation.molarMassBKgPerMol,
      substrateDensityKgPerM3: simulation.substrateDensityKgPerM3,
      depositDensityKgPerM3: simulation.depositDensityKgPerM3,
      substratePorosity: simulation.substratePorosity,
      depositPorosity: simulation.depositPorosity,
      boundaryMode: simulation.boundaryMode,
      boundaryAMolPerM2: simulation.boundaryAMolPerM2,
      boundaryBMolPerM2: simulation.boundaryBMolPerM2,
    },
    diagnostics: surfaceDiagnostics(simulation),
    externalAInventoryMol: simulation.externalAInventoryMol,
    externalBInventoryMol: simulation.externalBInventoryMol,
    arrays,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `reactive-surface-seed-${simulation.seed}-tick-${simulation.tick}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
});

function animate(now: number): void {
  animationScheduled = false;
  if (!running) return;
  if (running && now - lastStep >= 125) {
    stepSurface(simulation);
    lastStep = now;
    render();
  }
  if (running) {
    animationScheduled = true;
    requestAnimationFrame(animate);
  }
}

reset();
window.addEventListener("resize", resize);
resize();
