import {
  AREA_RADIUS, DIRS, INPUT_PER_TICK, MAX_CAPACITY, MAX_INPUT_RATE, RESERVOIR, RULES, SITES, bondsOf, reservoirLeft, color, create, diagnostics, directionTo, edgeList, facingSite, importSnapshot, mutate, step,
  type Circle, type StartMode, type State,
} from "./model";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");
app.innerHTML = `
  <main>
    <header><h1>Geometric Chemistry</h1><p>Hexagonally packed circles with 12 perimeter sites and internal chord graphs under one local rulebook. An invented sandbox, not literal chemistry and not a claim of self-replication.</p></header>
    <div class="layout">
      <section class="view">
        <canvas id="geo-canvas" class="geo-canvas" width="900" height="800" aria-label="Hexagonal circle packing: click a circle to inspect its chord graph, bonds and rule history"></canvas>
        <p class="hint">Legend: fill hue = chord count and rotation, saturation = integrity, lightness = energy. Dots are the 12 sites; bright dots face a neighbor. Thin lines are chords; thick lines between circles are bonds. White ring = selected circle. The dim hexagon is the bounded active area.</p>
      </section>
      <aside>
        <section><h2>Controls</h2>
          <div class="buttons"><button id="geo-play" type="button">Pause</button><button id="geo-step" type="button">Single step</button></div>
          <label for="geo-seed">Seed (0–4294967295)</label>
          <div class="seed-row"><input id="geo-seed" type="number" min="0" max="4294967295" step="1" value="12345"><button id="geo-reset" type="button">Restart</button></div>
          <label for="geo-start">Starting arrangement</label>
          <select id="geo-start"><option value="cluster">One seven-circle cluster</option><option value="scatter">Random scattered circles</option></select>
          <label for="geo-rate">Energy input: units per tick (0–${MAX_INPUT_RATE}) and reservoir capacity (0 = unlimited). Applied on restart.</label>
          <div class="seed-row"><input id="geo-rate" type="number" min="0" max="${MAX_INPUT_RATE}" step="1" value="${INPUT_PER_TICK}" aria-label="Energy units per tick"><input id="geo-capacity" type="number" min="0" max="${MAX_CAPACITY}" step="1" value="${RESERVOIR}" aria-label="Reservoir capacity, 0 for unlimited"></div>
          <label for="geo-speed">Speed (ticks per second): <span id="geo-speed-value">8</span></label>
          <input id="geo-speed" type="range" min="1" max="60" value="8">
          <label>Mutate selected circle: toggle one chord between sites</label>
          <div class="seed-row"><input id="geo-site-a" type="number" min="0" max="11" step="1" value="0" aria-label="Site A"><input id="geo-site-b" type="number" min="0" max="11" step="1" value="6" aria-label="Site B"><button id="geo-mutate" type="button">Toggle chord</button></div>
          <div class="buttons"><button id="geo-export" type="button">Export snapshot</button></div>
          <label for="geo-import">Import snapshot (pauses)</label><input id="geo-import" type="file" accept=".json,application/json">
          <p id="geo-error" class="error" role="status"></p>
        </section>
        <section><h2>Run status</h2><p id="geo-status" class="hint"></p><dl id="geo-perf"></dl></section>
        <section><h2>System ledger</h2><dl id="geo-diagnostics"></dl></section>
        <section><h2>Rule activations</h2><dl id="geo-rules"></dl></section>
        <section><h2>Circle inspection</h2><div id="geo-inspection">Select a circle.</div></section>
        <section><h2>Rule-trigger history</h2><div id="geo-history">Select a circle.</div></section>
      </aside>
    </div>
  </main>`;

function el<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing ${selector}`);
  return found;
}
const canvas = el<HTMLCanvasElement>("#geo-canvas");
const context = canvas.getContext("2d");
if (!context) throw new Error("Canvas is not supported");
const ctx = context;
const seed = el<HTMLInputElement>("#geo-seed");
const start = el<HTMLSelectElement>("#geo-start");
const speed = el<HTMLInputElement>("#geo-speed");
const rateInput = el<HTMLInputElement>("#geo-rate");
const capacityInput = el<HTMLInputElement>("#geo-capacity");
const play = el<HTMLButtonElement>("#geo-play");
const error = el<HTMLParagraphElement>("#geo-error");
const output = el<HTMLDListElement>("#geo-diagnostics");
const status = el<HTMLParagraphElement>("#geo-status");
const perf = el<HTMLDListElement>("#geo-perf");
const rules = el<HTMLDListElement>("#geo-rules");
const inspection = el<HTMLDivElement>("#geo-inspection");
const history = el<HTMLDivElement>("#geo-history");
let state: State = create(12345, "cluster");
let selected: number | null = null;
let running = true;
let last: number | null = null;
let accumulator = 0;
let halted: string | null = null;
let lastRender = 0;
let lastAdvance = performance.now();
const RENDER_INTERVAL = 1000 / 30;
const FRAME_BUDGET_MS = 12;
// Rolling step-time statistics so slow ticks are visible rather than guessed at.
const perfStats = { samples: 0, totalMs: 0, maxMs: 0, recent: [] as number[] };

function timedStep(): boolean {
  const t0 = performance.now();
  try { step(state); } catch (err) {
    halted = `Simulation halted at tick ${state.tick + 1}: ${err instanceof Error ? err.message : String(err)}`;
    setRunning(false);
    return false;
  }
  const ms = performance.now() - t0;
  perfStats.samples++; perfStats.totalMs += ms; perfStats.maxMs = Math.max(perfStats.maxMs, ms);
  perfStats.recent.push(ms); if (perfStats.recent.length > 120) perfStats.recent.shift();
  lastAdvance = performance.now();
  return true;
}
function resetPerf(): void { perfStats.samples = 0; perfStats.totalMs = 0; perfStats.maxMs = 0; perfStats.recent.length = 0; halted = null; lastAdvance = performance.now(); }

const SQRT3 = Math.sqrt(3);
const SIZE = Math.min(canvas.width / (3 * AREA_RADIUS + 2.5), canvas.height / (SQRT3 * (2 * AREA_RADIUS + 1.5)));
const RADIUS = SIZE * SQRT3 / 2;
function center(c: { q: number; r: number }): [number, number] {
  return [canvas.width / 2 + 1.5 * SIZE * c.q, canvas.height / 2 + SQRT3 * SIZE * (c.r + c.q / 2)];
}
function sitePoint(c: Circle, site: number, scale = 1): [number, number] {
  const [x, y] = center(c);
  const angle = (site * Math.PI) / 6;
  return [x + Math.cos(angle) * RADIUS * scale, y + Math.sin(angle) * RADIUS * scale];
}

function setRunning(value: boolean): void {
  running = value;
  play.textContent = running ? "Pause" : "Resume";
  last = null;
  accumulator = 0;
}

function describe(dl: HTMLDListElement, entries: [string, string | number][]): void {
  dl.replaceChildren(...entries.flatMap(([label, value]) => {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = label; dd.textContent = String(value); return [dt, dd];
  }));
}

function render(): void {
  ctx.fillStyle = "#080e19";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const [cx, cy] = center({ q: 0, r: 0 });
  ctx.strokeStyle = "#22304a"; ctx.lineWidth = 1; ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3, rad = SIZE * (1.5 * AREA_RADIUS + 1);
    ctx[i ? "lineTo" : "moveTo"](cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
  }
  ctx.closePath(); ctx.stroke();
  const byId = new Map(state.circles.map(c => [c.id, c]));
  const occupied = new Set(state.circles.map(c => `${c.q},${c.r}`));
  ctx.strokeStyle = "#dfe8f5"; ctx.lineWidth = 5; ctx.beginPath();
  for (const b of state.bonds) {
    const a = byId.get(b.a), z = byId.get(b.b);
    if (!a || !z) continue;
    ctx.moveTo(...center(a)); ctx.lineTo(...center(z));
  }
  ctx.stroke();
  for (const c of state.circles) {
    const [x, y] = center(c);
    ctx.fillStyle = color(c);
    ctx.beginPath(); ctx.arc(x, y, RADIUS - 1, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = c.id === selected ? "#ffffff" : "#34445c"; ctx.lineWidth = c.id === selected ? 3 : 1; ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 1.5; ctx.beginPath();
    for (const [a, b] of edgeList(c.graph)) { ctx.moveTo(...sitePoint(c, a, 0.9)); ctx.lineTo(...sitePoint(c, b, 0.9)); }
    ctx.stroke();
    for (let s = 0; s < SITES; s++) {
      const d = (s - 1) / 2;
      const faces = s % 2 === 1 && occupied.has(`${c.q + DIRS[d]![0]},${c.r + DIRS[d]![1]}`);
      ctx.fillStyle = faces ? "#ffe9a8" : "rgba(255,255,255,0.45)";
      const [px, py] = sitePoint(c, s, 0.9);
      ctx.beginPath(); ctx.arc(px, py, faces ? 2.6 : 1.6, 0, Math.PI * 2); ctx.fill();
    }
  }
  const d = diagnostics(state);
  describe(output, [
    ["Tick", state.tick], ["Circles / bonded circles / bonds", `${state.circles.length} / ${d.bonded} / ${state.bonds.length}`],
    ["Total chords (material in structure)", d.chords],
    ["Energy input: rate per tick / capacity / supplied so far", `${state.rate} / ${state.capacity === 0 ? "unlimited" : state.capacity} / ${state.injected}`],
    ["Energy: remaining input / in circles / heat", `${state.capacity === 0 ? "∞" : reservoirLeft(state)} / ${state.circles.reduce((t, c) => t + c.energy, 0)} / ${state.heat}`],
    ["Energy / material conservation error", `${d.energyError} / ${d.materialError}`],
    ["Contacts with no reaction", state.nullContacts],
  ]);
  describe(rules, RULES.map(r => [r, state.counts[r]]));
  const circleEnergy = state.circles.reduce((t, c) => t + c.energy, 0);
  const recent = perfStats.recent.length ? perfStats.recent.reduce((a, b) => a + b, 0) / perfStats.recent.length : 0;
  const sinceAdvance = Math.round(performance.now() - lastAdvance);
  status.textContent = halted ? halted
    : !running ? "Paused."
    : document.hidden ? "Browser tab hidden: animation frames are suspended, so ticks pause until the tab is visible again."
    : reservoirLeft(state) === 0 && circleEnergy === 0 ? "Running, but energy is exhausted (input reservoir and all circles at 0). Ticks advance; no rule can fire. Raise the reservoir capacity (0 = unlimited) and restart to keep driving the system."
    : reservoirLeft(state) === 0 ? "Running on residual energy only: input reservoir is empty, remaining circle energy will dissipate to heat."
    : state.rate === 0 && circleEnergy === 0 ? "Running, but energy input rate is 0 and all circles are at 0 energy; nothing can fire."
    : "Running.";
  status.style.color = halted ? "#ffb7a9" : "";
  describe(perf, [
    ["Step time: recent avg / overall avg / worst (ms)", `${recent.toFixed(3)} / ${(perfStats.samples ? perfStats.totalMs / perfStats.samples : 0).toFixed(3)} / ${perfStats.maxMs.toFixed(2)}`],
    ["Last tick advanced", running ? `${sinceAdvance} ms ago` : "paused"],
    ["Bounded history / events kept", `${state.events.length} / 200`],
  ]);
  const c = selected === null ? undefined : byId.get(selected);
  if (!c) { inspection.textContent = "Select a circle."; history.textContent = "Select a circle."; return; }
  const chords = edgeList(c.graph).map(([a, b]) => `${a}-${b}`).join(", ") || "none";
  const bonds = bondsOf(state, c.id).map(b => {
    const other = byId.get(b.a === c.id ? b.b : b.a)!;
    return `${other.id} (site ${facingSite(directionTo(c, other))})`;
  }).join(", ") || "none";
  inspection.textContent = `Circle ${c.id} at (${c.q}, ${c.r}), rotation ${c.rot * 30}°. Energy ${c.energy}, integrity ${c.integrity}, material reserve ${c.reserve}. Color ${color(c)}. Chords: ${chords}. Bonds: ${bonds}.`;
  const events = state.events.filter(e => e.circle === c.id);
  history.textContent = events.length ? events.slice(-25).map(e => `Tick ${e.tick} ${e.rule}: ${e.text}`).join(" | ") : "No recorded rule triggers for this circle.";
}

play.addEventListener("click", () => { setRunning(!running); render(); });
el<HTMLButtonElement>("#geo-step").addEventListener("click", () => { setRunning(false); timedStep(); render(); });
el<HTMLButtonElement>("#geo-reset").addEventListener("click", () => {
  const n = Number(seed.value);
  if (seed.value.trim() === "" || !Number.isInteger(n) || n < 0 || n > 0xffffffff) { error.textContent = "Enter an integer seed from 0 to 4294967295."; return; }
  try {
    state = create(n, start.value as StartMode, { rate: Number(rateInput.value), capacity: Number(capacityInput.value) });
  } catch (err) { error.textContent = err instanceof Error ? err.message : "Invalid energy input."; return; }
  selected = null; error.textContent = ""; resetPerf();
  setRunning(false); render();
});
speed.addEventListener("input", () => { el<HTMLSpanElement>("#geo-speed-value").textContent = speed.value; });
canvas.addEventListener("click", e => {
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width * canvas.width;
  const y = (e.clientY - rect.top) / rect.height * canvas.height;
  selected = state.circles.find(c => { const [cx2, cy2] = center(c); return Math.hypot(cx2 - x, cy2 - y) <= RADIUS; })?.id ?? null;
  render();
});
el<HTMLButtonElement>("#geo-mutate").addEventListener("click", () => {
  const a = Number(el<HTMLInputElement>("#geo-site-a").value), b = Number(el<HTMLInputElement>("#geo-site-b").value);
  if (selected === null || !mutate(state, selected, a, b)) error.textContent = "Select a circle, choose two different sites 0–11, and ensure it has enough energy and material.";
  else error.textContent = "";
  render();
});
el<HTMLButtonElement>("#geo-export").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url; link.download = "geometric-chemistry.json"; link.click();
  URL.revokeObjectURL(url);
});
el<HTMLInputElement>("#geo-import").addEventListener("change", async e => {
  const input = e.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    if (file.size > 500_000) throw new Error("Snapshot is too large.");
    state = importSnapshot(await file.text()); selected = null;
    seed.value = String(state.seed); start.value = state.mode; rateInput.value = String(state.rate); capacityInput.value = String(state.capacity); resetPerf();
    setRunning(false); error.textContent = ""; render();
  } catch (err) {
    error.textContent = `Import failed: ${err instanceof Error ? err.message : "invalid snapshot"}`;
  } finally { input.value = ""; }
});

function frame(time: number): void {
  if (running) {
    if (last !== null) accumulator += Math.min(time - last, 250);
    last = time;
    const interval = 1000 / Number(speed.value);
    const deadline = performance.now() + FRAME_BUDGET_MS;
    let budget = 8;
    // Bounded by both tick count and wall time so a slow step can never freeze the tab.
    while (accumulator >= interval && budget-- > 0 && performance.now() < deadline) {
      if (!timedStep()) break;
      accumulator -= interval;
    }
    accumulator = Math.min(accumulator, interval * 8);
  }
  if (time - lastRender >= RENDER_INTERVAL) { lastRender = time; render(); }
  requestAnimationFrame(frame);
}
document.addEventListener("visibilitychange", () => { last = null; accumulator = 0; render(); });
render();
requestAnimationFrame(frame);
