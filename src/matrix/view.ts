import { create, diagnostics, importSnapshot, metrics, mutate, SIZE, step, type State } from "./model";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");
app.innerHTML = `
  <main>
    <header><h1>Matrix Chemistry 001</h1><p>An invented deterministic artificial-life sandbox, not literal chemistry.</p></header>
    <div class="layout">
      <section class="view">
        <canvas id="matrix-grid" width="576" height="576" aria-label="Matrix grid: click a symbol to inspect its connected assembly"></canvas>
        <p class="hint">Click a symbol to inspect it. Lines are bonds; colors are symbol kinds. The white outline marks the selected symbol.</p>
        <p class="hint">A detached fragment is a candidate, not evidence of reproduction. No independent propagation is assumed.</p>
      </section>
      <aside>
        <section><h2>Controls</h2>
          <div class="buttons"><button id="matrix-play" type="button">Pause</button><button id="matrix-step" type="button">Single step</button></div>
          <label for="matrix-seed">Seed (0–4294967295)</label>
          <div class="seed-row"><input id="matrix-seed" type="number" min="0" max="4294967295" step="1" value="12345"><button id="matrix-reset" type="button">Restart</button></div>
          <label for="matrix-start">Starting pool</label>
          <select id="matrix-start"><option value="seed">3×3 germinal seed + resources</option><option value="random">Fully random free pool</option></select>
          <label for="matrix-speed">Speed (ticks per second): <span id="matrix-speed-value">10</span></label>
          <input id="matrix-speed" type="range" min="1" max="60" value="10">
          <div class="buttons"><button id="matrix-mutate" type="button">Mutate selected symbol</button><button id="matrix-export" type="button">Export snapshot</button></div>
          <label for="matrix-import">Import snapshot (pauses)</label><input id="matrix-import" type="file" accept=".json,application/json">
          <p id="matrix-error" class="error" role="status"></p>
        </section>
        <section><h2>System</h2><dl id="matrix-diagnostics"></dl></section>
        <section><h2>Assembly and local inspection</h2><div id="matrix-inspection">Select a symbol.</div></section>
        <section><h2>Assembly history</h2><div id="matrix-history">Select a symbol.</div></section>
      </aside>
    </div>
  </main>`;

function el<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing ${selector}`);
  return found;
}
const canvas = el<HTMLCanvasElement>("#matrix-grid");
const context = canvas.getContext("2d");
if (!context) throw new Error("Canvas is not supported");
const ctx = context;
const seed = el<HTMLInputElement>("#matrix-seed");
const start = el<HTMLSelectElement>("#matrix-start");
const speed = el<HTMLInputElement>("#matrix-speed");
const play = el<HTMLButtonElement>("#matrix-play");
const error = el<HTMLParagraphElement>("#matrix-error");
const output = el<HTMLDListElement>("#matrix-diagnostics");
const inspection = el<HTMLDivElement>("#matrix-inspection");
const history = el<HTMLDivElement>("#matrix-history");
let state: State = create(12345);
let selected: number | null = null;
let running = true;
let last: number | null = null;
let accumulator = 0;
const colors = ["#ffbf69", "#71d7c7", "#c5a5ff", "#ff8e9e"];

function setRunning(value: boolean): void {
  running = value;
  play.textContent = running ? "Pause" : "Resume";
  last = null;
  accumulator = 0;
}

function render(): void {
  const cell = canvas.width / SIZE;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#080e19";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#8293ad";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const b of state.bonds) {
    const a = state.particles[b.a]!, z = state.particles[b.b]!;
    ctx.moveTo((a.x + 0.5) * cell, (a.y + 0.5) * cell);
    ctx.lineTo((z.x + 0.5) * cell, (z.y + 0.5) * cell);
  }
  ctx.stroke();
  for (const p of state.particles) {
    ctx.fillStyle = colors[p.kind]!;
    ctx.fillRect(p.x * cell + 2, p.y * cell + 2, cell - 4, cell - 4);
    if (p.id === selected) {
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
      ctx.strokeRect(p.x * cell + 0.5, p.y * cell + 0.5, cell - 1, cell - 1);
    }
  }
  const d = diagnostics(state);
  const entries: [string, string | number][] = [
    ["Tick", state.tick], ["Free / bound symbols", `${d.free} / ${d.bound}`],
    ["Bonds / connected assemblies (size ≥ 2)", `${d.bonds} / ${d.assemblies}`],
    ["Energy: bank / remaining input / heat", `${state.bank} / ${state.reservoir} / ${state.heat}`],
    ["Conserved energy (including bond potential)", state.initialEnergy + d.energyError],
    ["Material / energy conservation error", `${d.materialError} / ${d.energyError}`],
  ];
  output.replaceChildren(...entries.flatMap(([label, value]) => {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = label; dd.textContent = String(value); return [dt, dd];
  }));
  const assembly = state.assemblies.find(a => selected !== null && a.members.includes(selected));
  const p = selected === null ? undefined : state.particles[selected];
  if (!assembly || !p) {
    inspection.textContent = "Select a symbol.";
    history.textContent = "Select a symbol.";
    return;
  }
  const local = { id: assembly.id, members: assembly.members.filter(id => {
    const q = state.particles[id]!;
    return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) <= 2;
  }) };
  const format = (values: number[]): string => values.map(v => v.toFixed(3)).join(" / ");
  inspection.textContent = `Assembly ${assembly.id}, ${assembly.members.length} symbols. Symbol ${p.id}, kind ${p.kind}, (${p.x}, ${p.y}). Uptake / catalytic exchange / integrity / transport: assembly ${format(metrics(state, assembly))}; local radius 2 ${format(metrics(state, local))}. Rates are per symbol per elapsed tick; integrity is bonds per symbol.`;
  const events = state.events.filter(e => e.assembly === assembly.id);
  history.textContent = events.length ? events.map(e => `Tick ${e.tick}: ${e.text}`).join(" | ") : "No recorded events for this assembly.";
}

play.addEventListener("click", () => { setRunning(!running); render(); });
el<HTMLButtonElement>("#matrix-step").addEventListener("click", () => { setRunning(false); step(state); render(); });
el<HTMLButtonElement>("#matrix-reset").addEventListener("click", () => {
  const n = Number(seed.value);
  if (seed.value.trim() === "" || !Number.isInteger(n) || n < 0 || n > 0xffffffff) { error.textContent = "Enter an integer seed from 0 to 4294967295."; return; }
  state = create(n, start.value === "seed"); selected = null; error.textContent = "";
  setRunning(false); render();
});
speed.addEventListener("input", () => { el<HTMLSpanElement>("#matrix-speed-value").textContent = speed.value; });
canvas.addEventListener("click", e => {
  const rect = canvas.getBoundingClientRect();
  const x = Math.floor((e.clientX - rect.left) / rect.width * SIZE);
  const y = Math.floor((e.clientY - rect.top) / rect.height * SIZE);
  selected = state.particles.find(p => p.x === x && p.y === y)?.id ?? null;
  render();
});
el<HTMLButtonElement>("#matrix-mutate").addEventListener("click", () => {
  if (selected === null || !mutate(state, selected)) error.textContent = "Select a symbol and ensure enough energy is available.";
  else error.textContent = "";
  render();
});
el<HTMLButtonElement>("#matrix-export").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url; link.download = "matrix-chemistry-001.json"; link.click();
  URL.revokeObjectURL(url);
});
el<HTMLInputElement>("#matrix-import").addEventListener("change", async e => {
  const input = e.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    if (file.size > 300_000) throw new Error("Snapshot is too large.");
    const imported = importSnapshot(await file.text());
    state = imported; selected = null; seed.value = String(state.seed); start.value = state.seeded ? "seed" : "random";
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
    let budget = 8;
    while (accumulator >= interval && budget-- > 0) { step(state); accumulator -= interval; }
    accumulator = Math.min(accumulator, interval * 8);
    render();
  }
  requestAnimationFrame(frame);
}
render();
requestAnimationFrame(frame);
