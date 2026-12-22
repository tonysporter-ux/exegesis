/**
 * Chemical Field Lab -- a standalone view wiring model.ts's own,
 * already-tested circle mechanics (bonding, growth, fragmentation,
 * movement, all via its real `step()`) together with
 * chemical-field.ts's construction-gated background medium, and (as of
 * the chamber/metabolism roadmap's final wiring step) cross-feeding.ts's
 * neighbor-to-neighbor energy exchange. Each frame: step(state)
 * [existing circle rules], then stepChemicalField(field) [diffusion],
 * then regenerateField(field) [ambient inflow], then
 * exploitField(state, field) [construction-gated uptake], then
 * crossFeedAdjacentCircles(state, field) [shape-matched neighbor
 * exchange -- see cross-feeding.ts's own header comment for the real
 * trigger condition and why]. Neither model.ts nor chemical-field.ts
 * was changed to build this -- see each module's own header comment
 * for what is and isn't modeled here.
 */
import {
  create, step, mutate, edgeList, diagnostics, bondsOf, hasEdge, type Circle, type State,
} from "./model";
import {
  NUM_SPECIES, SPECIES, RECEPTOR_PAIRS, UPTAKE_RATE, UPKEEP_RATE, DIVISION_THRESHOLD, INITIAL_CONCENTRATION_MAX,
  createChemicalField, stepChemicalField, regenerateField, exploitField, applyUpkeep, attemptDivision, totalField, type ChemicalField,
} from "./chemical-field";
import { crossFeedAdjacentCircles, CROSS_FEED_AMOUNT } from "./cross-feeding";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app");

const SPECIES_COLOR = ["#ff6b6b", "#4dd27a", "#5aa7ff"]; // one per species, same order as SPECIES
const SPECIES_LEGEND = SPECIES.map((name, k) => `<span style="color:${SPECIES_COLOR[k]}">${name}</span> (receptor ${RECEPTOR_PAIRS[k]![0]}-${RECEPTOR_PAIRS[k]![1]})`).join(", ");

app.innerHTML = `<main>
  <header>
    <h1>EXEGESIS | Chemical Field Lab</h1>
    <p>Circles from Geometric Circle Chemistry, plus a real diffusing background of ${NUM_SPECIES} chemical channels (${SPECIES_LEGEND}). A circle can only draw energy from a species if its own chord graph currently has that species' specific receptor chord grown -- which species it can exploit depends entirely on its own construction, not on anything automatic. Existing is not free: every circle pays a flat metabolic upkeep every tick regardless of what it does, so a circle that never grows (and keeps) a receptor, or that drifts somewhere already drawn down, runs a deficit and eventually starves -- the same real consequence as a structural collapse (every chord shed, every bond released, reset to blank). A circle that instead keeps a sustained real surplus buds off a new circle onto an adjacent empty cell, splitting its energy and reserve in half -- the reward side of the same pressure. A circle can also feed a neighbor straight from its own local field, letting that neighbor gain energy it couldn't otherwise reach, but only when its own strongest chord opening -- reacted through chemically, per its own site and how many chords converge there -- comes out a shape the neighbor's own opening can actually admit; basic emergent metabolism from shape-matching geometry, and never a cost to the circle whose opening made it possible. See the labs' own README/ARCHITECTURE notes: species names and the receptor mapping are deliberately arbitrary labels, not a model of real chemistry.</p>
  </header>
  <div class="layout">
    <section class="view">
      <canvas id="cf-canvas" width="900" height="720" style="width:100%;height:auto;background:#071321" aria-label="Circles over a diffusing chemical field"></canvas>
      <p class="hint">Click a circle to inspect it. Faint hexagon tint behind each circle shows local field concentration (red = carbon, green = nitrogen, blue = sulfur). A colored line across a circle means it has grown that species' receptor chord.</p>
    </section>
    <aside>
      <section>
        <h2>Controls</h2>
        <label for="cf-seed">Seed</label>
        <input id="cf-seed" type="number" min="0" max="4294967295" value="12345">
        <label for="cf-mode">Population</label>
        <select id="cf-mode">
          <option value="scatter">24 scattered circles</option>
          <option value="cluster">7-circle cluster</option>
        </select>
        <div class="buttons">
          <button id="cf-reset" type="button">Restart</button>
          <button id="cf-step" type="button">Step</button>
          <button id="cf-run" type="button">Run</button>
        </div>
        <label for="cf-circle">Inspect circle</label>
        <select id="cf-circle"></select>
        <label>Toggle chord between sites</label>
        <div class="seed-row">
          <input id="cf-a" type="number" min="0" max="11" value="0" aria-label="First site">
          <input id="cf-b" type="number" min="0" max="11" value="6" aria-label="Second site">
          <button id="cf-mutate" type="button">Toggle</button>
        </div>
        <p id="cf-error" class="error" role="status"></p>
      </section>
      <section>
        <h2>Diagnostics</h2>
        <dl id="cf-stats" aria-live="polite"></dl>
      </section>
    </aside>
  </div>
</main>`;

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(id);
  return e as T;
}

const canvas = el<HTMLCanvasElement>("cf-canvas");
const context = canvas.getContext("2d");
if (!context) throw new Error("Canvas unavailable");
// Narrowed to a fresh binding: TS doesn't carry the above null-check's
// narrowing of `context` into the function declarations below.
const ctx: CanvasRenderingContext2D = context;
const selector = el<HTMLSelectElement>("cf-circle");
const stats = el<HTMLElement>("cf-stats");
const errorEl = el<HTMLElement>("cf-error");
const runButton = el<HTMLButtonElement>("cf-run");

let state: State = create(12345, "scatter");
state.rate = 0; // the chemical field is this lab's only energy input -- model.ts's own flat reservoir stays off
let field: ChemicalField = createChemicalField(12345);
let selected = state.circles[0]!.id;
let running = false;
let last = 0;

const RADIUS = 23;
// Same hex pixel mapping internal-lab.ts uses for its own circles, so
// field cells and circles line up exactly (both are positioned in the
// same q, r space).
function center(c: { q: number; r: number }): [number, number] {
  return [450 + 43.5 * c.q, 360 + Math.sqrt(3) * 29 * (c.r + c.q / 2)];
}
function point(c: Circle, s: number): [number, number] {
  const [x, y] = center(c);
  const a = (s * Math.PI) / 6;
  return [x + Math.cos(a) * RADIUS * 0.88, y + Math.sin(a) * RADIUS * 0.88];
}
function hexCorner(cx: number, cy: number, i: number): [number, number] {
  const angle = (Math.PI / 180) * (60 * i);
  return [cx + RADIUS * 1.02 * Math.cos(angle), cy + RADIUS * 1.02 * Math.sin(angle)];
}

// Purely cosmetic: each circle's drawn body is a smooth, irregular
// "blob" instead of a perfect circle, so the lab doesn't visually
// imply a uniformity the model never claimed. This is skin only --
// deterministic and seeded from the circle's own id so it's stable
// frame to frame (no flicker), and it never touches the perfect
// RADIUS*0.88 circle `point()` uses for chord/site geometry, which
// stays exact for every structural line drawn on top.
function blobRadiusFactor(id: number, angle: number): number {
  const seed = (id * 2654435761) >>> 0;
  const h1 = ((seed % 97) / 97) * Math.PI * 2;
  const h2 = (((seed >>> 8) % 89) / 89) * Math.PI * 2;
  const a1 = 0.07 + ((seed % 11) / 11) * 0.05;
  const a2 = 0.03 + (((seed >>> 4) % 7) / 7) * 0.03;
  return 1 + a1 * Math.sin(3 * angle + h1) + a2 * Math.sin(5 * angle + h2);
}
function drawBlobBody(cx: number, cy: number, id: number): void {
  const n = 16;
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const angle = (i / n) * Math.PI * 2;
    const r = RADIUS * blobRadiusFactor(id, angle);
    pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  ctx.beginPath();
  const start = mid(pts[n - 1]!, pts[0]!);
  ctx.moveTo(start[0], start[1]);
  for (let i = 0; i < n; i++) {
    const cur = pts[i]!, next = pts[(i + 1) % n]!;
    const m = mid(cur, next);
    ctx.quadraticCurveTo(cur[0], cur[1], m[0], m[1]);
  }
  ctx.closePath();
}

function drawField(): void {
  for (const [cellId, concentrations] of field.cells) {
    const q = Math.floor(cellId / 128) - 64, r = (cellId % 128) - 64;
    const [cx, cy] = center({ q, r });
    if (cx < -RADIUS || cx > 900 + RADIUS || cy < -RADIUS || cy > 720 + RADIUS) continue;
    const [cr, cg, cb] = concentrations.map((v) => Math.max(0, Math.min(255, Math.round((v / INITIAL_CONCENTRATION_MAX) * 255))));
    ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, 0.22)`;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const [hx, hy] = hexCorner(cx, cy, i);
      if (i === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.fill();
  }
}

function draw(): void {
  ctx.fillStyle = "#071321";
  ctx.fillRect(0, 0, 900, 720);
  drawField();

  const byId = new Map(state.circles.map((c) => [c.id, c]));
  ctx.strokeStyle = "#f0f5ff";
  ctx.lineWidth = 4;
  for (const b of state.bonds) {
    const a = byId.get(b.a), z = byId.get(b.b);
    if (!a || !z) continue;
    ctx.beginPath();
    ctx.moveTo(...center(a));
    ctx.lineTo(...center(z));
    ctx.stroke();
  }

  for (const c of state.circles) {
    const [x, y] = center(c);
    drawBlobBody(x, y, c.id);
    ctx.fillStyle = c.id === selected ? "#355b79" : "#244357";
    ctx.fill();
    ctx.strokeStyle = c.id === selected ? "#ffdd84" : "#7094a8";
    ctx.lineWidth = c.id === selected ? 3 : 1;
    ctx.stroke();

    // Every non-receptor chord in neutral white, same as the other geometric labs.
    const receptorEdgeKeys = new Set(RECEPTOR_PAIRS.map(([a, b]) => `${a},${b}`));
    ctx.strokeStyle = "#d0e9f4";
    ctx.lineWidth = 1.2;
    for (const [a, b] of edgeList(c.graph)) {
      if (receptorEdgeKeys.has(`${a},${b}`)) continue;
      ctx.beginPath();
      ctx.moveTo(...point(c, a));
      ctx.lineTo(...point(c, b));
      ctx.stroke();
    }
    // Then each grown receptor chord in its own species color, on top.
    for (let k = 0; k < NUM_SPECIES; k++) {
      const [a, b] = RECEPTOR_PAIRS[k]!;
      if (!hasEdge(c.graph, a, b)) continue;
      ctx.strokeStyle = SPECIES_COLOR[k]!;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(...point(c, a));
      ctx.lineTo(...point(c, b));
      ctx.stroke();
    }
    ctx.fillStyle = "#f3f7ff";
    ctx.font = "11px sans-serif";
    ctx.fillText(String(c.id), x - 5, y + 4);
  }

  if (selector.options.length !== state.circles.length) {
    selector.replaceChildren(
      ...state.circles.map((c) => {
        const o = document.createElement("option");
        o.value = String(c.id);
        o.textContent = `Circle ${c.id}`;
        return o;
      })
    );
  }
  const c = byId.get(selected) ?? state.circles[0]!;
  selector.value = String(c.id);
  const d = diagnostics(state);
  const fieldTotals = totalField(field);
  const rows: [string, string][] = [
    ["Tick", String(state.tick)],
    ["Circles", String(state.circles.length)],
    ["Bonds", String(state.bonds.length)],
    ["Selected bonded neighbors", String(bondsOf(state, c.id).length)],
    ...SPECIES.map((name, k): [string, string] => [
      `Field total / absorbed: ${name}`,
      `${fieldTotals[k]!.toFixed(1)} / ${field.totalAbsorbed[k]!.toFixed(1)}`,
    ]),
    ["Selected circle's receptors", SPECIES.filter((_, k) => hasEdge(c.graph, ...RECEPTOR_PAIRS[k]!)).join(", ") || "none"],
    ["Model energy / material error", `${d.energyError.toFixed(2)} / ${d.materialError}`],
    ["Uptake cap per circle per species per tick", String(UPTAKE_RATE)],
    ["Metabolic upkeep per circle per tick (natural limit)", String(UPKEEP_RATE)],
    ["Collapse events, structural or starved (shared counter)", String(state.counts.fragment)],
    ["...of which starved specifically (unmet upkeep)", String(field.starved)],
    ["Division threshold (energy, natural limit's reward)", String(DIVISION_THRESHOLD)],
    ["Division events, model-shared grow counter", String(state.counts.grow)],
    ["...of which were divisions specifically", String(field.divided)],
    ["Cross-feed amount per successful direction per tick", String(CROSS_FEED_AMOUNT)],
    ["Transfer events, model-shared transfer counter", String(state.counts.transfer)],
    ["...of which were cross-feeds specifically", String(field.crossFed)],
  ];
  stats.replaceChildren(
    ...rows.flatMap(([k, v]) => {
      const dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = k;
      dd.textContent = v;
      return [dt, dd];
    })
  );
}

function advance(): void {
  try {
    step(state);
    stepChemicalField(field);
    regenerateField(field); // ambient inflow, not a one-time deposit -- see chemical-field.ts's own REGEN_RATE comment
    exploitField(state, field);
    applyUpkeep(state, field); // natural limit, cost side: existing is not free -- see chemical-field.ts's own header comment
    attemptDivision(state, field); // natural limit, reward side: sustained surplus buds off a new circle
    crossFeedAdjacentCircles(state, field); // chamber/metabolism roadmap's final step: shape-matched neighbor-to-neighbor energy exchange -- see cross-feeding.ts's own header comment
    errorEl.textContent = "";
  } catch (e) {
    running = false;
    runButton.textContent = "Run";
    errorEl.textContent = String(e);
  }
  draw();
}

el<HTMLButtonElement>("cf-step").addEventListener("click", () => {
  running = false;
  runButton.textContent = "Run";
  advance();
});
runButton.addEventListener("click", () => {
  running = !running;
  runButton.textContent = running ? "Pause" : "Run";
  last = 0;
});
el<HTMLButtonElement>("cf-reset").addEventListener("click", () => {
  const input = el<HTMLInputElement>("cf-seed");
  const seed = Number(input.value);
  if (input.value.trim() === "" || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    errorEl.textContent = "Invalid seed";
    return;
  }
  state = create(seed, el<HTMLSelectElement>("cf-mode").value === "scatter" ? "scatter" : "cluster");
  state.rate = 0;
  field = createChemicalField(seed);
  selected = state.circles[0]!.id;
  running = false;
  runButton.textContent = "Run";
  errorEl.textContent = "";
  draw();
});
selector.addEventListener("change", () => {
  selected = Number(selector.value);
  draw();
});
canvas.addEventListener("click", (e) => {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) * 900) / r.width;
  const y = ((e.clientY - r.top) * 720) / r.height;
  const c = state.circles.find((c) => {
    const [cx, cy] = center(c);
    return Math.hypot(cx - x, cy - y) <= RADIUS;
  });
  if (c) {
    selected = c.id;
    draw();
  }
});
el<HTMLButtonElement>("cf-mutate").addEventListener("click", () => {
  const a = Number(el<HTMLInputElement>("cf-a").value), b = Number(el<HTMLInputElement>("cf-b").value);
  errorEl.textContent = Number.isInteger(a) && Number.isInteger(b) && mutate(state, selected, a, b) ? "" : "Invalid sites or insufficient energy/material";
  draw();
});
function frame(time: number): void {
  if (running && (last === 0 || time - last >= 125)) {
    advance();
    last = time;
  }
  requestAnimationFrame(frame);
}
draw();
requestAnimationFrame(frame);
