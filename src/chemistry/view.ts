import {
  createChemistrySimulation,
  stepChemistrySimulation,
  MIN_PLANETS,
  MAX_PLANETS,
  DEFAULT_CHEMISTRY_MERGE_STEPS,
  type ChemistrySimulation,
  type ChemistryBody,
} from "./index";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");
app.innerHTML = `
  <main>
    <header>
      <h1>Planet Chemistry</h1>
      <p>Real Gray-Scott chemistry per planet, real gravity, real merge-and-resimulate on contact</p>
    </header>
    <div class="layout">
      <section class="view" aria-label="Planets with chemistry, orbiting a star">
        <canvas aria-label="Orbiting planets, colored by their own chemistry; click a body to inspect it"></canvas>
        <p class="hint">Gold: star · colored circles: planets, tinted by their own density/cohesion/volatility · white ring: selected body. Click to inspect.</p>
      </section>
      <aside>
        <section>
          <h2>Controls</h2>
          <div class="buttons"><button id="play" type="button">Pause</button><button id="step" type="button">Single step</button></div>
          <label for="planets">Planet count (${MIN_PLANETS}-${MAX_PLANETS})</label>
          <input id="planets" type="number" min="${MIN_PLANETS}" max="${MAX_PLANETS}" step="1" value="4">
          <label for="seed">Seed (0-4294967295)</label>
          <div class="seed-row"><input id="seed" type="number" min="0" max="4294967295" step="1" value="12345"><button id="reset" type="button">Restart</button></div>
          <p id="error" class="error" role="status"></p>
          <label for="merge-steps">Chemistry re-simulation steps on merge <span id="merge-steps-value"></span></label>
          <input id="merge-steps" type="range" min="50" max="1500" step="50" value="${DEFAULT_CHEMISTRY_MERGE_STEPS}">
          <p class="hint">No principled default exists for this (see mergeOriginFields's own doc comment) -- explore it.</p>
          <label for="zoom">Zoom <span id="zoom-value"></span></label>
          <input id="zoom" type="range" min="0.3" max="3" step="0.1" value="1">
          <label for="speed">Speed <span id="speed-value"></span></label>
          <input id="speed" type="range" min="0.25" max="4" step="0.25" value="1">
        </section>
        <section><h2>System</h2><dl id="diagnostics"></dl></section>
        <section><h2>Body inspection</h2><div id="inspection">Select a body in the view.</div></section>
        <section><h2>Merge log</h2><div id="merge-log">No merges yet.</div></section>
        <p class="disclaimer">Chemistry resolution is 24x24 and the star/planet masses, orbit spacing, and collision radius are invented, stated conventions, not physically calibrated -- see src/chemistry/index.ts's own doc comment.</p>
      </aside>
    </div>
  </main>`;

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element: ${selector}`);
  return found;
}
const canvas = element<HTMLCanvasElement>("canvas");
const context = canvas.getContext("2d");
if (!context) throw new Error("Canvas is not supported");
const ctx = context;
const play = element<HTMLButtonElement>("#play");
const planetsInput = element<HTMLInputElement>("#planets");
const seedInput = element<HTMLInputElement>("#seed");
const mergeSteps = element<HTMLInputElement>("#merge-steps");
const zoom = element<HTMLInputElement>("#zoom");
const speed = element<HTMLInputElement>("#speed");
const error = element<HTMLParagraphElement>("#error");
const output = element<HTMLDListElement>("#diagnostics");
const inspection = element<HTMLDivElement>("#inspection");
const mergeLogEl = element<HTMLDivElement>("#merge-log");

const TICK_MS = 1000 / 30; // one simulation tick per rendered frame at speed 1x

let simulation: ChemistrySimulation = createChemistrySimulation(12345, 4);
let running = true;
let selected: number | null = null;
let lastFrame: number | null = null;
let accumulator = 0;
let width = 1;
let height = 1;
let busy = false;

function setRunning(value: boolean): void {
  running = value;
  play.textContent = running ? "Pause" : "Play";
  lastFrame = null;
  accumulator = 0;
}
function project(body: { x: number; y: number }) {
  const scale = (Math.min(width, height) / 400) * Number(zoom.value);
  return { x: width / 2 + body.x * scale, y: height / 2 - body.y * scale };
}
function format(value: number): string { return value.toPrecision(5); }

/** Maps a planet's own current chemistry (mean density/cohesion/
 * volatility) to an RGB color -- a real reading of its actual channel
 * data, not a decorative random color, so two visually similar
 * planets genuinely have similar chemistry and a merge's resulting
 * color is a real blend, not just a lerp for show. */
function meanOf(arr: Float64Array): number {
  let sum = 0;
  for (const v of arr) sum += v;
  return arr.length > 0 ? sum / arr.length : 0;
}
function chemistryColor(body: ChemistryBody): string {
  const density = meanOf(body.chemistry.channels.density ?? new Float64Array(0));
  const cohesion = meanOf(body.chemistry.channels.cohesion ?? new Float64Array(0));
  const volatility = meanOf(body.chemistry.channels.volatility ?? new Float64Array(0));
  const r = Math.round(Math.min(1, density) * 255);
  const g = Math.round(Math.min(1, cohesion) * 255);
  const b = Math.round(Math.min(1, volatility * 2) * 255);
  return `rgb(${r}, ${g}, ${b})`;
}
function displayRadius(mass: number): number {
  // Visual-only scale, independent of bodyRadius's physical collision
  // radius -- chosen so planet masses 20-200 and the star (50000)
  // both render as visibly distinct, legible sizes on screen.
  return Math.max(3, Math.cbrt(mass) * 1.1);
}

function draw(): void {
  ctx.clearRect(0, 0, width, height);
  const starPoint = project(simulation.star);
  if (Number.isFinite(starPoint.x) && Number.isFinite(starPoint.y)) {
    ctx.beginPath();
    ctx.arc(starPoint.x, starPoint.y, displayRadius(simulation.star.mass), 0, Math.PI * 2);
    ctx.fillStyle = "#ffc66b";
    ctx.fill();
    if (simulation.star.id === selected) {
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  for (const body of simulation.bodies) {
    const point = project(body);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    ctx.beginPath();
    ctx.arc(point.x, point.y, displayRadius(body.mass), 0, Math.PI * 2);
    ctx.fillStyle = chemistryColor(body);
    ctx.fill();
    if (body.id === selected) {
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  const totalMass = simulation.star.mass + simulation.bodies.reduce((sum, b) => sum + b.mass, 0);
  output.innerHTML = `
    <dt>Tick</dt><dd>${simulation.tick}</dd>
    <dt>Planet count</dt><dd>${simulation.bodies.length}</dd>
    <dt>Total mass</dt><dd>${format(totalMass)}</dd>
    <dt>Merges so far</dt><dd>${simulation.mergeLog.length}</dd>`;

  const selectedBody: ChemistryBody | undefined =
    simulation.star.id === selected ? simulation.star : simulation.bodies.find((b) => b.id === selected);
  if (selectedBody) {
    const density = meanOf(selectedBody.chemistry.channels.density ?? new Float64Array(0));
    const energy = meanOf(selectedBody.chemistry.channels.energy ?? new Float64Array(0));
    const cohesion = meanOf(selectedBody.chemistry.channels.cohesion ?? new Float64Array(0));
    const volatility = meanOf(selectedBody.chemistry.channels.volatility ?? new Float64Array(0));
    inspection.innerHTML = `<dl>
      <dt>ID</dt><dd>${selectedBody.id}${selectedBody.id === 0 ? " (star)" : ""}</dd>
      <dt>Mass</dt><dd>${format(selectedBody.mass)}</dd>
      <dt>Position (x, y)</dt><dd>(${format(selectedBody.x)}, ${format(selectedBody.y)})</dd>
      <dt>Forced presets (A/B)</dt><dd>${selectedBody.presetA} / ${selectedBody.presetB}</dd>
      <dt>Mean density / energy</dt><dd>${format(density)} / ${format(energy)}</dd>
      <dt>Mean cohesion / volatility</dt><dd>${format(cohesion)} / ${format(volatility)}</dd>
    </dl>`;
  } else {
    inspection.innerHTML = "Select a body in the view.";
  }

  if (simulation.mergeLog.length === 0) {
    mergeLogEl.innerHTML = "No merges yet.";
  } else {
    mergeLogEl.innerHTML = `<ol>${simulation.mergeLog
      .slice(-8)
      .reverse()
      .map(
        (m) =>
          `<li>tick ${m.tick}: planet ${m.absorbedId} (${m.presets.absorbedPresetA}/${m.presets.absorbedPresetB}) absorbed into ${m.survivorId} -- mass ${format(m.absorbedMass)} + ${format(m.survivorMassBefore)} = ${format(m.combinedMass)}</li>`,
      )
      .join("")}</ol>`;
  }

  element<HTMLSpanElement>("#zoom-value").textContent = `${Number(zoom.value).toFixed(1)}x`;
  element<HTMLSpanElement>("#speed-value").textContent = `${Number(speed.value).toFixed(2)}x`;
  element<HTMLSpanElement>("#merge-steps-value").textContent = String(mergeSteps.value);
}

function restart(seed: number, planetCount: number): void {
  simulation = createChemistrySimulation(seed, planetCount);
  selected = null;
  error.textContent = "";
  lastFrame = null;
  accumulator = 0;
  draw();
}

play.addEventListener("click", () => setRunning(!running));
element<HTMLButtonElement>("#step").addEventListener("click", () => {
  setRunning(false);
  if (!busy) {
    busy = true;
    stepChemistrySimulation(simulation, { chemistryMergeSteps: Number(mergeSteps.value) });
    busy = false;
  }
  draw();
});
element<HTMLButtonElement>("#reset").addEventListener("click", () => {
  const seedValue = Number(seedInput.value);
  const planetValue = Number(planetsInput.value);
  if (seedInput.value.trim() === "" || !Number.isInteger(seedValue) || seedValue < 0 || seedValue > 0xffffffff) {
    error.textContent = "Enter a seed: an integer from 0 to 4294967295.";
    return;
  }
  if (!Number.isInteger(planetValue) || planetValue < MIN_PLANETS || planetValue > MAX_PLANETS) {
    error.textContent = `Enter a planet count from ${MIN_PLANETS} to ${MAX_PLANETS}.`;
    return;
  }
  restart(seedValue, planetValue);
});
zoom.addEventListener("input", draw);
speed.addEventListener("input", draw);
mergeSteps.addEventListener("input", draw);
canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  let closest = 14;
  selected = null;
  const candidates: Array<{ x: number; y: number; id: number }> = [
    { x: simulation.star.x, y: simulation.star.y, id: simulation.star.id },
    ...simulation.bodies.map((b) => ({ x: b.x, y: b.y, id: b.id })),
  ];
  for (const body of candidates) {
    const point = project(body);
    const distance = Math.hypot(point.x - (event.clientX - bounds.left), point.y - (event.clientY - bounds.top));
    if (distance < closest) {
      closest = distance;
      selected = body.id;
    }
  }
  draw();
});
function resize(): void {
  const bounds = canvas.getBoundingClientRect();
  width = bounds.width;
  height = bounds.height;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  draw();
}
function frame(now: number): void {
  if (running && !busy) {
    if (lastFrame !== null) accumulator += Math.min(now - lastFrame, 80) * Number(speed.value);
    lastFrame = now;
    if (accumulator >= TICK_MS) {
      accumulator -= TICK_MS;
      busy = true;
      stepChemistrySimulation(simulation, { chemistryMergeSteps: Number(mergeSteps.value) });
      busy = false;
    }
    draw();
  }
  requestAnimationFrame(frame);
}
new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(frame);
