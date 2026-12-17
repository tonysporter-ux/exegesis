import { createSimulation, diagnostics, stepSimulation, TIME_STEP, type Body, type Mode } from "./index";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");
app.innerHTML = `
  <main>
    <header>
      <h1>Gravitational Well</h1>
      <p>Seeded, self-gravitating disk · Newtonian, dimensionless units</p>
    </header>
    <div class="layout">
      <section class="view" aria-label="Gravitational disk">
        <canvas aria-label="Orbiting disk; click a body to inspect it"></canvas>
        <p class="hint">Gold: moving star · blue: disk particles · white ring: selected body. Click to inspect.</p>
      </section>
      <aside>
        <section>
          <h2>Controls</h2>
          <div class="buttons"><button id="play" type="button">Pause</button><button id="step" type="button">Single step</button></div>
          <label for="mode">Physics mode</label>
          <select id="mode">
            <option value="gravity">A · Gravity only</option>
            <option value="contact">B · Gravity + elastic contact</option>
            <option disabled>C · Gas/dust (not implemented)</option>
          </select>
          <label for="seed">Seed (0–4294967295)</label>
          <div class="seed-row"><input id="seed" type="number" min="0" max="4294967295" step="1" value="12345"><button id="reset" type="button">Restart</button></div>
          <p id="error" class="error" role="status"></p>
          <label for="zoom">Zoom <span id="zoom-value"></span></label>
          <input id="zoom" type="range" min="0.5" max="3" step="0.1" value="1">
          <label for="speed">Speed <span id="speed-value"></span></label>
          <input id="speed" type="range" min="0.25" max="2" step="0.25" value="1">
        </section>
        <section><h2>System</h2><dl id="diagnostics"></dl><p id="warning" class="error" role="alert"></p></section>
        <section><h2>Body inspection</h2><div id="inspection">Select a body in the view.</div></section>
        <p class="disclaimer">Bound and escaping are instantaneous two-body estimates relative to the star, not permanent labels. Orbiting is a subset of bound bodies with appreciable tangential motion.</p>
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
const mode = element<HTMLSelectElement>("#mode");
const seed = element<HTMLInputElement>("#seed");
const zoom = element<HTMLInputElement>("#zoom");
const speed = element<HTMLInputElement>("#speed");
const error = element<HTMLParagraphElement>("#error");
const warning = element<HTMLParagraphElement>("#warning");
const output = element<HTMLDListElement>("#diagnostics");
const inspection = element<HTMLDivElement>("#inspection");

let simulation = createSimulation(12345, "gravity");
let activeSeed = 12345;
let running = true;
let selected: number | null = null;
let lastFrame: number | null = null;
let accumulator = 0;
let width = 1;
let height = 1;
let unstable = false;

function setRunning(value: boolean): void {
  running = value;
  play.textContent = running ? "Pause" : "Play";
  lastFrame = null;
  accumulator = 0;
}
function project(body: Body) {
  const scale = Math.min(width, height) / 12 * Number(zoom.value);
  return { x: width / 2 + body.position.x * scale, y: height / 2 - body.position.y * scale };
}
function format(value: number): string { return value.toPrecision(5); }
function vector(v: { x: number; y: number }): string { return `(${format(v.x)}, ${format(v.y)})`; }

function draw(): void {
  ctx.clearRect(0, 0, width, height);
  for (const body of simulation.bodies) {
    const point = project(body);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    ctx.beginPath();
    ctx.arc(point.x, point.y, body.id === 0 ? 7 : 3, 0, Math.PI * 2);
    ctx.fillStyle = body.id === 0 ? "#ffc66b" : "#79c8ff";
    ctx.fill();
    if (body.id === selected) {
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  const d = diagnostics(simulation);
  if (!d.finite || Math.abs(d.energyDrift) > 0.05) {
    unstable = true;
    setRunning(false);
    warning.textContent = "Numerical instability detected (non-finite state or energy drift above 5%). Restart to continue.";
  }
  output.innerHTML = `
    <dt>Time</dt><dd>${format(simulation.time)}</dd>
    <dt>Total mass</dt><dd>${format(d.mass)}</dd>
    <dt>Center of mass (x, y)</dt><dd>${vector(d.center)}</dd>
    <dt>Momentum (x, y)</dt><dd>${vector(d.momentum)}</dd>
    <dt>Angular momentum (z)</dt><dd>${format(d.angularMomentum)}</dd>
    <dt>Kinetic energy</dt><dd>${format(d.kinetic)}</dd>
    <dt>Total energy</dt><dd>${format(d.energy)}</dd>
    <dt>Relative energy drift</dt><dd>${format(d.energyDrift)}</dd>
    <dt>Bound / orbiting subset / escaping</dt><dd>${d.bound} / ${d.orbiting} / ${d.escaping}</dd>`;
  const body = simulation.bodies.find((item) => item.id === selected);
  inspection.innerHTML = body
    ? `<dl><dt>ID</dt><dd>${body.id}${body.id === 0 ? " (star)" : ""}</dd><dt>Mass</dt><dd>${format(body.mass)}</dd>
       <dt>Position (x, y)</dt><dd>${vector(body.position)}</dd><dt>Velocity (x, y)</dt><dd>${vector(body.velocity)}</dd></dl>`
    : "Select a body in the view.";
  element<HTMLSpanElement>("#zoom-value").textContent = `${Number(zoom.value).toFixed(1)}×`;
  element<HTMLSpanElement>("#speed-value").textContent = `${Number(speed.value).toFixed(2)}×`;
}
function restart(value: number): void {
  activeSeed = value;
  seed.value = String(value);
  simulation = createSimulation(value, mode.value as Mode);
  selected = null;
  unstable = false;
  warning.textContent = "";
  error.textContent = "";
  lastFrame = null;
  accumulator = 0;
  draw();
}
play.addEventListener("click", () => { if (!unstable) setRunning(!running); });
element<HTMLButtonElement>("#step").addEventListener("click", () => {
  setRunning(false);
  if (!unstable) stepSimulation(simulation);
  draw();
});
element<HTMLButtonElement>("#reset").addEventListener("click", () => {
  const value = Number(seed.value);
  if (seed.value.trim() === "" || !Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    error.textContent = "Enter an integer from 0 to 4294967295.";
    return;
  }
  restart(value);
});
mode.addEventListener("change", () => restart(activeSeed));
zoom.addEventListener("input", draw);
speed.addEventListener("input", draw);
canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  let closest = 12;
  selected = null;
  for (const body of simulation.bodies) {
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
  if (running) {
    if (lastFrame !== null) accumulator += Math.min((now - lastFrame) / 1000, 0.08) * Number(speed.value);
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
