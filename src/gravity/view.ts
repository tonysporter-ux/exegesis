import { createSimulation, diagnostics, stepSimulation, TIME_STEP, type Body, type Mode } from "./index";
import {
  createAccretionSimulation,
  stepAccretionSimulation,
  ACCRETION_TIME_STEP,
  MIN_ACCRETION_PARTICLES,
  MAX_ACCRETION_PARTICLES,
  DEFAULT_ACCRETION_MERGE_STEPS,
  isGasGiant,
  type AccretionSimulation,
  type AccretionBody,
} from "./accretion";
import { convexHull, ringPointsForShape, type Point } from "./hull";
import { writePlanetHandoff, type HabitabilityVerdict } from "@planet/index";
import { createRng } from "@core/rng";
import { materialLabel, surfaceLabel, surfaceMaterial, dominantMaterial, materialLayers, materialDef, materialStateLabel, materialPhase, type MaterialFraction } from "./materials";

/** The real habitability verdict for a body at handoff time: genuinely
 * liquid water at the surface, or not, derived from its own real
 * surface material and temperature (materials.ts) -- the one fact the
 * Planet Deep-Dive's biology ladder is physically gated on (see
 * planet/index.ts's own doc comment on HabitabilityVerdict for why
 * liquid water specifically). */
function habitabilityFor(body: AccretionBody): HabitabilityVerdict {
  const surface = surfaceMaterial(body.composition);
  const phase = materialPhase(surface, body.temperatureK);
  if (surface !== "water ice") {
    return {
      hasLiquidWaterSurface: false,
      note: `surface is ${surfaceLabel(body.composition, body.temperatureK)} -- no water present at the surface, so this world can never begin the biology ladder regardless of its own chemistry's internal structure`,
    };
  }
  if (phase === "solid") {
    return { hasLiquidWaterSurface: false, note: `surface is frozen water ice at ${body.temperatureK.toFixed(1)}K -- too cold for liquid water` };
  }
  if (phase === "vapor") {
    return { hasLiquidWaterSurface: false, note: `surface is water vapor (boiled away) at ${body.temperatureK.toFixed(1)}K -- too hot for liquid water` };
  }
  return { hasLiquidWaterSurface: true, note: `surface is liquid water at ${body.temperatureK.toFixed(1)}K -- real abiogenesis conditions present` };
}

type ExtendedMode = Mode | "accretion";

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
        <p class="hint" id="hint">Gold: moving star · blue: disk particles · white ring: selected body. Click to inspect.</p>
      </section>
      <aside>
        <section>
          <h2>Controls</h2>
          <div class="buttons"><button id="play" type="button">Pause</button><button id="step" type="button">Single step</button></div>
          <label for="mode">Physics mode</label>
          <select id="mode">
            <option value="gravity">A · Gravity only</option>
            <option value="contact">B · Gravity + elastic contact</option>
            <option value="accretion">C · Accretion (real merges + chemistry)</option>
          </select>
          <label for="count" id="count-label">Body count</label>
          <input id="count" type="number" min="1" max="150" step="1" value="80">
          <label for="seed">Seed (0–4294967295)</label>
          <div class="seed-row"><input id="seed" type="number" min="0" max="4294967295" step="1" value="12345"><button id="reset" type="button">Restart</button></div>
          <p id="error" class="error" role="status"></p>
          <div id="merge-steps-row">
            <label for="merge-steps">Chemistry re-simulation steps on merge <span id="merge-steps-value"></span></label>
            <input id="merge-steps" type="range" min="25" max="500" step="25" value="${DEFAULT_ACCRETION_MERGE_STEPS}">
            <p class="hint">No principled default exists for this (see mergeOriginFields's own doc comment) -- explore it.</p>
          </div>
          <label for="zoom">Zoom <span id="zoom-value"></span></label>
          <input id="zoom" type="range" min="0.5" max="3" step="0.1" value="1">
          <label for="speed">Speed <span id="speed-value"></span></label>
          <input id="speed" type="range" min="0.25" max="2" step="0.25" value="1">
        </section>
        <section><h2>System</h2><dl id="diagnostics"></dl><p id="warning" class="error" role="alert"></p></section>
        <section><h2>Body inspection</h2><div id="inspection">Select a body in the view.</div></section>
        <section id="merge-log-section"><h2>Merge log</h2><div id="merge-log">No merges yet.</div></section>
        <p class="disclaimer" id="disclaimer">Bound and escaping are instantaneous two-body estimates relative to the star, not permanent labels. Orbiting is a subset of bound bodies with appreciable tangential motion.</p>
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
const countInput = element<HTMLInputElement>("#count");
const countLabel = element<HTMLLabelElement>("#count-label");
const seed = element<HTMLInputElement>("#seed");
const zoom = element<HTMLInputElement>("#zoom");
const speed = element<HTMLInputElement>("#speed");
const mergeSteps = element<HTMLInputElement>("#merge-steps");
const mergeStepsRow = element<HTMLDivElement>("#merge-steps-row");
const error = element<HTMLParagraphElement>("#error");
const warning = element<HTMLParagraphElement>("#warning");
const output = element<HTMLDListElement>("#diagnostics");
const inspection = element<HTMLDivElement>("#inspection");
const mergeLogSection = element<HTMLElement>("#merge-log-section");
const mergeLogEl = element<HTMLDivElement>("#merge-log");
const hint = element<HTMLParagraphElement>("#hint");

type State =
  | { readonly kind: "classic"; simulation: ReturnType<typeof createSimulation> }
  | { readonly kind: "accretion"; simulation: AccretionSimulation };

let state: State = { kind: "classic", simulation: createSimulation(12345, "gravity") };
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
function format(value: number): string { return value.toPrecision(5); }
function vector(v: { x: number; y: number }): string { return `(${format(v.x)}, ${format(v.y)})`; }
function project(x: number, y: number) {
  const scale = (Math.min(width, height) / 12) * Number(zoom.value);
  return { x: width / 2 + x * scale, y: height / 2 - y * scale };
}

function meanOf(arr: Float64Array | undefined): number {
  if (!arr || arr.length === 0) return 0;
  let sum = 0;
  for (const v of arr) sum += v;
  return sum / arr.length;
}

/** A real cutaway diagram of this body's own real differentiated
 * layers (materialLayers) -- concentric circles, each one's real radius
 * normalized to a fixed display size (the real RATIO between layers is
 * what's being shown, not their absolute size at this sim's own tiny
 * scale), drawn outermost-first so each inner circle paints over it and
 * a visible ring remains for every outer layer. Real derived geometry,
 * not an illustration: the normalized radii come directly from
 * materialLayers' own real volumeForMass/radiusFromVolume math. Each
 * layer's legend line also shows that specific material's own real
 * state (materialStateLabel) at the body's one shared temperature --
 * this is how a real cross-material event like "water meets lava"
 * becomes visible per layer: a buried water-ice layer can read
 * "(water vapor (steam))" while the rock layer right next to it reads
 * "(molten (lava))", both checked against the same real number. */
function layerCutawayHtml(composition: readonly MaterialFraction[], mass: number, temperatureK: number): string {
  const layers = materialLayers(composition, mass);
  const maxRadius = layers[layers.length - 1]!.outerRadius || 1;
  const DISPLAY_RADIUS = 45;
  // Real radius ratios can span orders of magnitude -- a trace of
  // low-density gas occupies vastly more real volume than a dense rocky
  // core of the same mass, so a strictly real-radius-proportional circle
  // can shrink an inner layer below one visible pixel. That's correct
  // physics, not a bug, but an invisible layer teaches nothing. So: every
  // layer gets a stated minimum display radius (a simplifying display
  // convention, not a claim about real size); the real numbers are never
  // altered and always shown in the text legend. A note appears only
  // when this floor actually changed what's drawn.
  // Each successive layer (core outward) must get a strictly larger display
  // radius than the one before it, or a floored inner layer of the same
  // forced-minimum size would sit exactly under the next floored layer and
  // vanish completely when drawn over. MIN_RING_WIDTH scales down for many
  // layers so they still all fit inside DISPLAY_RADIUS.
  const MIN_RING_WIDTH = Math.max(3, Math.min(8, DISPLAY_RADIUS / (layers.length * 1.5)));
  let anyFloored = false;
  let prevDisplayR = 0;
  const displayRadii = layers.map((layer) => {
    const realR = (layer.outerRadius / maxRadius) * DISPLAY_RADIUS;
    const r = Math.max(realR, prevDisplayR + MIN_RING_WIDTH);
    if (r > realR + 0.01) anyFloored = true;
    prevDisplayR = r;
    return r;
  });
  const circles = displayRadii
    .map((r, i) => `<circle cx="50" cy="50" r="${r.toFixed(2)}" fill="${materialDef(layers[i]!.material).displayColor}" />`)
    .reverse() // surface (largest) first, core (smallest) last, so each paints over the one before it
    .join("");
  const legend = layers
    .map(
      (layer) =>
        `<li><span style="display:inline-block;width:0.8em;height:0.8em;background:${materialDef(layer.material).displayColor};border-radius:50%;margin-right:0.4em;"></span>${materialStateLabel(layer.material, temperatureK)} -- ${(layer.massFraction * 100).toFixed(0)}% of mass, real radius ${layer.innerRadius.toFixed(4)} to ${layer.outerRadius.toFixed(4)} (sim units)</li>`,
    )
    .join("");
  const note = anyFloored
    ? `<p style="margin:0.4em 0 0;font-size:0.85em;opacity:0.7;">Some inner layers are drawn enlarged to stay visible -- their real radii (far smaller in proportion) are given above, not the circle sizes.</p>`
    : "";
  return `<svg viewBox="0 0 100 100" width="90" height="90" style="vertical-align:middle">${circles}</svg><ul style="display:inline-block;vertical-align:middle;margin:0;padding-left:0.5em;list-style:none;">${legend}</ul>${note}`;
}
function chemistryColor(body: AccretionBody): string {
  const r = Math.round(Math.min(1, meanOf(body.chemistry.channels.density)) * 255);
  const g = Math.round(Math.min(1, meanOf(body.chemistry.channels.cohesion)) * 255);
  const b = Math.round(Math.min(1, meanOf(body.chemistry.channels.volatility) * 2) * 255);
  return `rgb(${r}, ${g}, ${b})`;
}

function updateModeUi(): void {
  const isAccretion = mode.value === "accretion";
  mergeStepsRow.style.display = isAccretion ? "block" : "none";
  mergeLogSection.style.display = isAccretion ? "block" : "none";
  countLabel.textContent = isAccretion ? "Particle count" : "Body count (disk particles)";
  countInput.min = isAccretion ? String(MIN_ACCRETION_PARTICLES) : "1";
  countInput.max = isAccretion ? String(MAX_ACCRETION_PARTICLES) : "150";
  hint.textContent = isAccretion
    ? "Gold: stationary star · colored clusters: accreted planets, tinted by their own real chemistry, shaped by their real accretion history · faint blue ring: gas giant (real atmosphere simulating) · white ring: selected body. Each body starts as a real named material (rock, iron-nickel, carbon, water ice, mercury, or hydrogen-helium gas), picked by real distance-from-star condensation; merges combine materials by mass, violent-enough impacts can melt rock into real lava, the inspector's own cutaway diagram shows real density-based differentiation -- heavier material sinking to the core, lighter material floating to the surface -- and each layer can independently boil away into real named vapor (steam, mercury vapor, vaporized rock or metal) once the body's shared temperature crosses that specific material's own real boiling point, so water meeting hot enough rock really does vaporize while the rock itself stays merely molten. Click to inspect."
    : "Gold: moving star · blue: disk particles · white ring: selected body. Click to inspect.";
  element<HTMLParagraphElement>("#disclaimer").textContent = isAccretion
    ? "Star is pinned stationary by deliberate choice, not a real two-body result. Chemistry resolution is 12x12 and mass/radius/orbit conventions are invented, stated choices -- see src/gravity/accretion.ts's own doc comment."
    : "Bound and escaping are instantaneous two-body estimates relative to the star, not permanent labels. Orbiting is a subset of bound bodies with appreciable tangential motion.";
}

function drawClassic(simulation: ReturnType<typeof createSimulation>): void {
  for (const body of simulation.bodies) {
    const point = project(body.position.x, body.position.y);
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
}

/** Renders a smooth path through a closed polygon by Catmull-Rom-ish
 * quadratic-curve smoothing between midpoints -- turns the hull's
 * straight facets into a soft, organic outline (an oblong hull reads
 * as an oblong blob, not a faceted gem), without changing where the
 * shape actually is. */
function drawSmoothPolygon(ctx2: CanvasRenderingContext2D, pts: readonly Point[]): void {
  if (pts.length < 3) {
    if (pts.length > 0) {
      const p = pts[0]!;
      ctx2.beginPath();
      ctx2.arc(p.x, p.y, 2, 0, Math.PI * 2);
      ctx2.fill();
    }
    return;
  }
  ctx2.beginPath();
  const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const first = mid(pts[pts.length - 1]!, pts[0]!);
  ctx2.moveTo(first.x, first.y);
  for (let i = 0; i < pts.length; i++) {
    const current = pts[i]!;
    const next = pts[(i + 1) % pts.length]!;
    const m = mid(current, next);
    ctx2.quadraticCurveTo(current.x, current.y, m.x, m.y);
  }
  ctx2.closePath();
  ctx2.fill();
}

/** Computes the irregular outline hull directly from a body's real
 * accretion history (every sub-particle's actual position/radius at
 * the moment it joined), in world coordinates, then converts to screen
 * points. A real chain-merge along a line genuinely renders oblong; a
 * tight clump genuinely renders round -- the shape is read off real
 * data, never randomized or invented for visual variety. */
function hullPointsForBody(body: AccretionBody): Point[] {
  const absoluteCircles = body.shape.map((p) => ({ x: body.x + p.dx, y: body.y + p.dy, radius: p.radius }));
  const ring = ringPointsForShape(absoluteCircles, 10);
  const hull = convexHull(ring);
  return hull.map((p) => project(p.x, p.y));
}

function drawAccretion(simulation: AccretionSimulation): void {
  for (const body of simulation.bodies) {
    const color = body.id === 0 ? "#ffc66b" : chemistryColor(body);
    const screenHull = hullPointsForBody(body);
    if (screenHull.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
      ctx.fillStyle = color;
      drawSmoothPolygon(ctx, screenHull);
    }
    // A real, derived marker -- not decoration: isGasGiant reads the
    // same mass threshold stepAccretionSimulation already used to
    // decide whether this body has a real atmosphere field running.
    if (isGasGiant(body, simulation.particleCount)) {
      const centerPoint = project(body.x, body.y);
      const scale = (Math.min(width, height) / 12) * Number(zoom.value);
      ctx.beginPath();
      ctx.arc(centerPoint.x, centerPoint.y, Math.max(8, body.radius * scale * 2.2), 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(180, 210, 255, 0.55)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    if (body.id === selected) {
      const centerPoint = project(body.x, body.y);
      const scale = (Math.min(width, height) / 12) * Number(zoom.value);
      ctx.beginPath();
      ctx.arc(centerPoint.x, centerPoint.y, Math.max(6, body.radius * scale * 1.6), 0, Math.PI * 2);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  let finite = Number.isFinite(simulation.tick);
  let totalMass = 0;
  for (const body of simulation.bodies) {
    finite &&= Number.isFinite(body.x) && Number.isFinite(body.y) && Number.isFinite(body.mass);
    totalMass += body.mass;
  }
  if (!finite) {
    unstable = true;
    setRunning(false);
    warning.textContent = "Numerical instability detected (non-finite state). Restart to continue.";
  }
  output.innerHTML = `
    <dt>Tick</dt><dd>${simulation.tick}</dd>
    <dt>Body count</dt><dd>${simulation.bodies.length}</dd>
    <dt>Total mass</dt><dd>${format(totalMass)}</dd>
    <dt>Merges so far</dt><dd>${simulation.mergeLog.length}</dd>`;

  const body = simulation.bodies.find((item) => item.id === selected);
  inspection.innerHTML = body
    ? `<dl>
        <dt>ID</dt><dd>${body.id}${body.id === 0 ? " (star)" : ""}</dd>
        <dt>Bulk composition (by mass)</dt><dd>${materialLabel(body.composition, body.temperatureK)}${body.composition.length > 1 ? ` (mixed: ${body.composition.map((f) => `${(f.massFraction * 100).toFixed(0)}% ${f.material}`).join(", ")})` : ""}</dd>
        <dt>Surface (what you'd see)</dt><dd>${surfaceLabel(body.composition, body.temperatureK)}${surfaceMaterial(body.composition) === dominantMaterial(body.composition) ? "" : " -- real density differentiation: lighter than the bulk-dominant material, so it floats to the surface"}</dd>
        <dt>Temperature (sim units)</dt><dd>${format(body.temperatureK)}</dd>
        <dt>Mass</dt><dd>${format(body.mass)}</dd>
        <dt>Accreted particle count</dt><dd>${body.shape.length}</dd>
        <dt>Position (x, y)</dt><dd>${vector({ x: body.x, y: body.y })}</dd>
        <dt>Velocity (x, y)</dt><dd>${vector({ x: body.vx, y: body.vy })}</dd>
        <dt>Mean density / energy</dt><dd>${format(meanOf(body.chemistry.channels.density))} / ${format(meanOf(body.chemistry.channels.energy))}</dd>
        <dt>Mean cohesion / volatility</dt><dd>${format(meanOf(body.chemistry.channels.cohesion))} / ${format(meanOf(body.chemistry.channels.volatility))}</dd>
        <dt>Real differentiated layers (core &#8594; surface)</dt><dd>${layerCutawayHtml(body.composition, body.mass, body.temperatureK)}</dd>
      </dl>`
    : "Select a body in the view.";

  mergeLogEl.innerHTML = simulation.mergeLog.length === 0
    ? "No merges yet."
    : `<ol>${simulation.mergeLog
        .slice(-10)
        .reverse()
        .map((m) => `<li>tick ${m.tick}: body ${m.absorbedId} absorbed into ${m.survivorId} -- mass ${format(m.absorbedMass)} + ${format(m.survivorMassBefore)} = ${format(m.combinedMass)} (now ${m.combinedParticleCount} accreted particles)</li>`)
        .join("")}</ol>`;
}

function draw(): void {
  ctx.clearRect(0, 0, width, height);
  if (state.kind === "classic") drawClassic(state.simulation);
  else drawAccretion(state.simulation);
  element<HTMLSpanElement>("#zoom-value").textContent = `${Number(zoom.value).toFixed(1)}×`;
  element<HTMLSpanElement>("#speed-value").textContent = `${Number(speed.value).toFixed(2)}×`;
  element<HTMLSpanElement>("#merge-steps-value").textContent = String(mergeSteps.value);
}

function restart(seedValue: number, extendedMode: ExtendedMode, count: number): void {
  activeSeed = seedValue;
  seed.value = String(seedValue);
  if (extendedMode === "accretion") {
    state = { kind: "accretion", simulation: createAccretionSimulation(seedValue, count) };
  } else {
    state = { kind: "classic", simulation: createSimulation(seedValue, extendedMode, count) };
  }
  selected = null;
  unstable = false;
  warning.textContent = "";
  error.textContent = "";
  lastFrame = null;
  accumulator = 0;
  updateModeUi();
  draw();
}

function stepOnce(): void {
  if (state.kind === "classic") stepSimulation(state.simulation);
  else stepAccretionSimulation(state.simulation, { chemistryMergeSteps: Number(mergeSteps.value) });
}

play.addEventListener("click", () => { if (!unstable) setRunning(!running); });
element<HTMLButtonElement>("#step").addEventListener("click", () => {
  setRunning(false);
  if (!unstable) stepOnce();
  draw();
});
element<HTMLButtonElement>("#reset").addEventListener("click", () => {
  const value = Number(seed.value);
  const count = Number(countInput.value);
  if (seed.value.trim() === "" || !Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    error.textContent = "Enter a seed: an integer from 0 to 4294967295.";
    return;
  }
  const extendedMode = mode.value as ExtendedMode;
  const minCount = extendedMode === "accretion" ? MIN_ACCRETION_PARTICLES : 1;
  const maxCount = extendedMode === "accretion" ? MAX_ACCRETION_PARTICLES : 150;
  if (!Number.isInteger(count) || count < minCount || count > maxCount) {
    error.textContent = `Enter a body count from ${minCount} to ${maxCount}.`;
    return;
  }
  restart(value, extendedMode, count);
});
mode.addEventListener("change", () => {
  updateModeUi();
  const extendedMode = mode.value as ExtendedMode;
  countInput.value = extendedMode === "accretion" ? "60" : "80";
  restart(activeSeed, extendedMode, Number(countInput.value));
});
zoom.addEventListener("input", draw);
speed.addEventListener("input", draw);
mergeSteps.addEventListener("input", draw);
canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  let closest = 12;
  selected = null;
  const candidates: Array<{ x: number; y: number; id: number }> =
    state.kind === "classic"
      ? state.simulation.bodies.map((b: Body) => ({ x: b.position.x, y: b.position.y, id: b.id }))
      : state.simulation.bodies.map((b) => ({ x: b.x, y: b.y, id: b.id }));
  for (const body of candidates) {
    const point = project(body.x, body.y);
    const distance = Math.hypot(point.x - (event.clientX - bounds.left), point.y - (event.clientY - bounds.top));
    if (distance < closest) {
      closest = distance;
      selected = body.id;
    }
  }
  draw();
  // Pause + click a planet, in accretion mode, hands that one planet's
  // real chemistry off to a dedicated tab that does nothing else --
  // requested directly, so a formed planet's own ongoing chemistry can
  // keep evolving with full computation dedicated to just it, rather
  // than sharing cycles with the other 50+ bodies in this simulation.
  if (!running && state.kind === "accretion" && selected !== null) {
    const body = state.simulation.bodies.find((b) => b.id === selected);
    if (body) {
      const gasGiant = isGasGiant(body, state.simulation.particleCount);
      const id = writePlanetHandoff({
        resolution: 12, // ACCRETION_RESOLUTION -- see accretion.ts
        channels: body.chemistry.channels,
        paramsA: body.chemistry.paramsA,
        paramsB: body.chemistry.paramsB,
        mass: body.mass,
        sourceLabel: body.id === 0
          ? "star"
          : `${surfaceLabel(body.composition, body.temperatureK)} ${gasGiant ? "gas giant" : "accreted planet"} (${body.shape.length} particle${body.shape.length === 1 ? "" : "s"})`,
        // A deterministic child of this simulation's own real root seed
        // (per rng.ts's own stated convention), not wall-clock
        // randomness, so the Deep-Dive's biology rng is reproducible
        // from the same real source that generated this body.
        rootSeed: createRng(state.simulation.seed).child(`body-${body.id}`).seed,
        habitability: habitabilityFor(body),
        ...(body.atmosphere ? { atmosphere: body.atmosphere } : {}),
      });
      window.open(`?experiment=planet&id=${id}`, "_blank");
    }
  }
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
  if (running && !unstable) {
    const ts = state.kind === "classic" ? TIME_STEP : ACCRETION_TIME_STEP;
    if (lastFrame !== null) accumulator += Math.min((now - lastFrame) / 1000, 0.08) * Number(speed.value);
    lastFrame = now;
    while (accumulator >= ts) {
      stepOnce();
      accumulator -= ts;
    }
    draw();
  }
  requestAnimationFrame(frame);
}
updateModeUi();
new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(frame);
