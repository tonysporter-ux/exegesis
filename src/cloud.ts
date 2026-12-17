import "./style.css";
import {
  createSimulation, diagnostics, stepSimulation, TIME_STEP, type Particle,
} from "./physics/index";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");

app.innerHTML = `
  <main>
    <header>
      <h1>Physical lab</h1>
      <p>Two seeded particle clouds · dimensionless gravity prototype</p>
    </header>
    <div class="layout">
      <section class="view" aria-label="Particle simulation">
        <canvas aria-label="Projected particle simulation; click a particle to inspect it"></canvas>
        <p class="hint">Click a particle to inspect it. Depth is projected onto the canvas.</p>
      </section>
      <aside>
        <section>
          <h2>Controls</h2>
          <div class="buttons">
            <button id="play" type="button">Pause</button>
            <button id="step" type="button">Single step</button>
          </div>
          <label for="seed">Seed (0–4294967295)</label>
          <div class="seed-row">
            <input id="seed" type="number" min="0" max="4294967295" step="1" value="12345">
            <button id="reset" type="button">Reset</button>
          </div>
          <p id="seed-error" class="error" role="status"></p>
          <label for="zoom">Zoom <span id="zoom-value"></span></label>
          <input id="zoom" type="range" min="0.5" max="3" step="0.1" value="1">
        </section>
        <section>
          <h2>System</h2>
          <dl id="diagnostics"></dl>
        </section>
        <section>
          <h2>Particle inspection</h2>
          <div id="inspection">Select a particle in the view.</div>
        </section>
        <p class="disclaimer">Illustrative physics only—not an astrophysical or SPH model.</p>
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
const play = element<HTMLButtonElement>("#play");
const step = element<HTMLButtonElement>("#step");
const seed = element<HTMLInputElement>("#seed");
const reset = element<HTMLButtonElement>("#reset");
const seedError = element<HTMLParagraphElement>("#seed-error");
const zoom = element<HTMLInputElement>("#zoom");
const zoomValue = element<HTMLSpanElement>("#zoom-value");
const output = element<HTMLDListElement>("#diagnostics");
const inspection = element<HTMLDivElement>("#inspection");

let simulation = createSimulation(12345);
let running = true;
let selected: number | null = null;
let lastFrame: number | null = null;
let accumulator = 0;
let width = 1;
let height = 1;

function project(particle: Particle): { x: number; y: number } {
  const scale = Math.min(width, height) / 9 * Number(zoom.value);
  return {
    x: width / 2 + (particle.position.x + particle.position.z * 0.3) * scale,
    y: height / 2 - (particle.position.y + particle.position.z * 0.2) * scale,
  };
}

function format(value: number): string {
  return value.toPrecision(5);
}

function vectorText(v: { x: number; y: number; z: number }): string {
  return `(${format(v.x)}, ${format(v.y)}, ${format(v.z)})`;
}

function draw(): void {
  ctx.clearRect(0, 0, width, height);
  const sorted = [...simulation.particles].sort((a, b) => a.position.z - b.position.z);
  for (const particle of sorted) {
    const point = project(particle);
    ctx.beginPath();
    ctx.arc(point.x, point.y, particle.id === selected ? 6 : 3.5, 0, Math.PI * 2);
    ctx.fillStyle = particle.id < simulation.particles.length / 2 ? "#79c8ff" : "#ffb27b";
    ctx.fill();
    if (particle.id === selected) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  const d = diagnostics(simulation);
  output.innerHTML = `
    <dt>Time</dt><dd>${format(simulation.time)}</dd>
    <dt>Total mass</dt><dd>${format(d.mass)}</dd>
    <dt>Momentum (x, y, z)</dt><dd>${vectorText(d.momentum)}</dd>
    <dt>Kinetic energy</dt><dd>${format(d.kinetic)}</dd>
    <dt>Softened gravity</dt><dd>${format(d.gravitational)}</dd>
    <dt>Contact energy</dt><dd>${format(d.contact)}</dd>
    <dt>Total energy</dt><dd>${format(d.energy)}</dd>
    <dt>Relative energy drift</dt><dd>${format(d.energyDrift)}</dd>
  `;
  const particle = simulation.particles.find((p) => p.id === selected);
  inspection.innerHTML = particle
    ? `<dl><dt>ID</dt><dd>${particle.id}</dd><dt>Mass</dt><dd>${format(particle.mass)}</dd>
       <dt>Position (x, y, z)</dt><dd>${vectorText(particle.position)}</dd>
       <dt>Velocity (x, y, z)</dt><dd>${vectorText(particle.velocity)}</dd></dl>`
    : "Select a particle in the view.";
  zoomValue.textContent = `${Number(zoom.value).toFixed(1)}×`;
}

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

function setRunning(value: boolean): void {
  running = value;
  play.textContent = running ? "Pause" : "Play";
  lastFrame = null;
  accumulator = 0;
}

play.addEventListener("click", () => setRunning(!running));
step.addEventListener("click", () => {
  setRunning(false);
  stepSimulation(simulation);
  draw();
});
reset.addEventListener("click", () => {
  const value = Number(seed.value);
  if (seed.value.trim() === "" || !Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    seedError.textContent = "Enter an integer from 0 to 4294967295.";
    return;
  }
  seedError.textContent = "";
  simulation = createSimulation(value);
  selected = null;
  lastFrame = null;
  accumulator = 0;
  draw();
});
zoom.addEventListener("input", draw);
canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  let closest = 12;
  selected = null;
  for (const particle of simulation.particles) {
    const point = project(particle);
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance < closest) {
      closest = distance;
      selected = particle.id;
    }
  }
  draw();
});

function frame(now: number): void {
  if (running) {
    if (lastFrame !== null) accumulator += Math.min((now - lastFrame) / 1000, 0.08);
    lastFrame = now;
    while (accumulator >= TIME_STEP) {
      stepSimulation(simulation);
      accumulator -= TIME_STEP;
    }
    draw();
  }
  requestAnimationFrame(frame);
}

new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(frame);
