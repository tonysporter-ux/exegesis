import {
  createChemistrySimulation,
  stepChemistrySimulation,
  MIN_PLANETS,
  MAX_PLANETS,
  DEFAULT_CHEMISTRY_MERGE_STEPS,
  type ChemistrySimulation,
  type ChemistryBody,
} from "./index";
import {
  advanceChemistryToContact,
  commitCollisionOutcome,
  inspectCollision,
  loadCollisionCheckpoint,
  restoreCollisionCheckpoint,
  type CollisionCheckpoint,
  type CollisionInspection,
} from "./collision-workflow";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");
app.innerHTML = `
  <main>
    <header>
      <h1>Planet Chemistry</h1>
      <p>Dimensionless gravity and per-planet Gray–Scott fields · inspect contacts before explicit handback</p>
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
          <label for="collision-mode">Collision handling</label>
          <select id="collision-mode">
            <option value="pause" selected>Pause at contact (inspect before handback)</option>
            <option value="merge">Legacy automatic merge</option>
          </select>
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
        <section>
          <h2>Collision event queue</h2>
          <p id="checkpoint-status" class="hint">No pending collision checkpoint.</p>
          <ol id="collision-history"></ol>
          <pre id="collision-inspection" class="collision-audit" hidden></pre>
          <div class="buttons">
            <button id="inspect-collision" type="button" disabled>Inspect event</button>
            <button id="commit-collision" type="button" disabled>Commit unchanged, mark unresolved &amp; resume</button>
            <button id="export-collision" type="button" disabled>Export checkpoint</button>
            <button id="export-history" type="button" disabled>Export event history</button>
          </div>
          <p class="hint">This orbital prototype has no impact-response model. Committing unresolved pairs keeps their exact separate state and suppresses repeat events until they separate; during that explicit unresolved interval, the orbital model can pass through them.</p>
        </section>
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
const collisionMode = element<HTMLSelectElement>("#collision-mode");
const checkpointStatus = element<HTMLParagraphElement>("#checkpoint-status");
const collisionHistoryEl = element<HTMLOListElement>("#collision-history");
const collisionInspectionEl = element<HTMLPreElement>("#collision-inspection");
const inspectCollisionButton = element<HTMLButtonElement>("#inspect-collision");
const commitCollisionButton = element<HTMLButtonElement>("#commit-collision");
const exportCollisionButton = element<HTMLButtonElement>("#export-collision");
const exportHistoryButton = element<HTMLButtonElement>("#export-history");

const TICK_MS = 1000 / 30; // one simulation tick per rendered frame at speed 1x
const COLLISION_STORAGE_KEY = "exegesis.chemistry.pending-collision.v1";
const COLLISION_HISTORY_KEY = "exegesis.chemistry.collision-history.v1";

let simulation: ChemistrySimulation = createChemistrySimulation(12345, 4);
let running = true;
let pendingCollision: CollisionCheckpoint | null = null;
let selectedCollision: CollisionCheckpoint | null = null;
let collisionInspection: CollisionInspection | null = null;
let collisionHistory: CollisionCheckpoint[] = [];
let resolvedCollisionIds = new Set<string>();
let checkpointStorageFailed = false;
const ignoredCollisionPairs = new Set<string>();
const committedCollisionIds = new Set<string>();
let selected: number | null = null;
let lastFrame: number | null = null;
let accumulator = 0;
let width = 1;
let height = 1;
let busy = false;

try {
  const savedHistory = localStorage.getItem(COLLISION_HISTORY_KEY);
  if (savedHistory) {
    const parsed: unknown = JSON.parse(savedHistory);
    if (Array.isArray(parsed)) {
      collisionHistory = parsed
        .map((value) => loadCollisionCheckpoint(JSON.stringify(value)))
        .filter((checkpoint): checkpoint is CollisionCheckpoint => checkpoint !== null)
        .slice(-20);
    }
  }
  const savedOutcomes = localStorage.getItem(`${COLLISION_HISTORY_KEY}.outcomes`);
  if (savedOutcomes) {
    const outcomes: unknown = JSON.parse(savedOutcomes);
    if (Array.isArray(outcomes)) resolvedCollisionIds = new Set(outcomes.filter((id): id is string => typeof id === "string"));
  }
  const saved = localStorage.getItem(COLLISION_STORAGE_KEY);
  const checkpoint = saved ? loadCollisionCheckpoint(saved) : null;
  if (checkpoint && restoreCollisionCheckpoint(simulation, checkpoint)) {
    pendingCollision = checkpoint;
    selectedCollision = checkpoint;
    if (!collisionHistory.some((event) => event.eventId === checkpoint.eventId)) {
      collisionHistory = [...collisionHistory, checkpoint].slice(-20);
    }
    running = false;
  } else if (saved) {
    localStorage.removeItem(COLLISION_STORAGE_KEY);
  }
} catch {
  checkpointStorageFailed = true;
}

function setRunning(value: boolean): void {
  if (value && pendingCollision) return;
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
  renderCollisionWorkflow();
}

function exportCheckpoint(checkpoint: CollisionCheckpoint): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(checkpoint, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${checkpoint.eventId}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function renderCollisionWorkflow(): void {
  checkpointStatus.textContent = pendingCollision
    ? checkpointStorageFailed
      ? `Paused at contact · checkpoint ${pendingCollision.eventId} · browser storage failed; export it now.`
      : `Paused at contact · checkpoint ${pendingCollision.eventId} · automatically saved in this browser.`
    : "No pending collision checkpoint.";
  collisionHistoryEl.replaceChildren(...collisionHistory.map((checkpoint) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const outcome = resolvedCollisionIds.has(checkpoint.eventId) ? " · committed unresolved" : "";
    button.textContent = `${checkpoint.eventId} (${checkpoint.contacts.map((pair) => `${pair.aId}–${pair.bId}`).join(", ")})${outcome}`;
    button.addEventListener("click", () => {
      selectedCollision = checkpoint;
      collisionInspection = null;
      collisionInspectionEl.hidden = true;
      inspectCollisionButton.disabled = false;
      commitCollisionButton.disabled = checkpoint !== pendingCollision;
      exportCollisionButton.disabled = false;
    });
    item.append(button);
    return item;
  }));
  inspectCollisionButton.disabled = !selectedCollision;
  commitCollisionButton.disabled = !pendingCollision || !collisionInspection;
  exportCollisionButton.disabled = !selectedCollision;
  exportHistoryButton.disabled = collisionHistory.length === 0;
  if (pendingCollision) play.textContent = "Paused for collision";
  else play.textContent = running ? "Pause" : "Play";
}

function advanceOneTick(): void {
  if (collisionMode.value === "pause") {
    const checkpoint = advanceChemistryToContact(
      simulation,
      { chemistryMergeSteps: Number(mergeSteps.value) },
      ignoredCollisionPairs,
    );
    if (checkpoint) {
      pendingCollision = checkpoint;
      selectedCollision = checkpoint;
      collisionInspection = null;
      collisionHistory = [...collisionHistory, checkpoint];
      collisionHistory = collisionHistory.slice(-20);
      running = false;
      lastFrame = null;
      accumulator = 0;
      try {
        localStorage.setItem(COLLISION_STORAGE_KEY, JSON.stringify(checkpoint));
        localStorage.setItem(COLLISION_HISTORY_KEY, JSON.stringify(collisionHistory));
      } catch {
        checkpointStorageFailed = true;
      }
    }
  } else {
    stepChemistrySimulation(simulation, { chemistryMergeSteps: Number(mergeSteps.value) });
  }
  draw();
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
  if (!busy && !pendingCollision) {
    busy = true;
    advanceOneTick();
    busy = false;
  }
  draw();
});
element<HTMLButtonElement>("#inspect-collision").addEventListener("click", () => {
  if (!selectedCollision) return;
  collisionInspection = inspectCollision(selectedCollision);
  collisionInspectionEl.textContent = JSON.stringify(collisionInspection, null, 2);
  collisionInspectionEl.hidden = false;
  draw();
});
element<HTMLButtonElement>("#commit-collision").addEventListener("click", () => {
  if (!pendingCollision || !collisionInspection || collisionInspection.eventId !== pendingCollision.eventId) return;
  try {
    for (const pair of commitCollisionOutcome(simulation, collisionInspection, committedCollisionIds)) {
      ignoredCollisionPairs.add(pair);
    }
    pendingCollision = null;
    resolvedCollisionIds.add(collisionInspection.eventId);
    try {
      localStorage.setItem(COLLISION_HISTORY_KEY, JSON.stringify(collisionHistory));
      localStorage.setItem(`${COLLISION_HISTORY_KEY}.outcomes`, JSON.stringify([...resolvedCollisionIds]));
    } catch {
      checkpointStatus.textContent = "Handback committed, but event-history storage failed; export the history before leaving.";
    }
    selectedCollision = null;
    collisionInspection = null;
    collisionInspectionEl.hidden = true;
    localStorage.removeItem(COLLISION_STORAGE_KEY);
    setRunning(true);
    draw();
  } catch (cause) {
    checkpointStatus.textContent = cause instanceof Error ? cause.message : "Collision handback failed; simulation remains paused.";
  }
});
element<HTMLButtonElement>("#export-collision").addEventListener("click", () => {
  if (selectedCollision) exportCheckpoint(selectedCollision);
});
exportHistoryButton.addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({
    version: 1,
    events: collisionHistory,
    unresolvedHandbacks: [...resolvedCollisionIds],
  }, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "chemistry-collision-history.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
});
element<HTMLButtonElement>("#reset").addEventListener("click", () => {
  if (pendingCollision) {
    error.textContent = "Inspect and commit or export the pending collision before restarting.";
    return;
  }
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
  ignoredCollisionPairs.clear();
  committedCollisionIds.clear();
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
      advanceOneTick();
      busy = false;
    }
    draw();
  }
  requestAnimationFrame(frame);
}
new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(frame);
