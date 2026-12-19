import { create, step, mutate, edgeList, diagnostics, bondsOf, type Circle, type State } from "./model";
import { intersectionCandidates, structuralLoad } from "./internal-geometry";
import { SPECIES, createOcean, stepOcean, massError, concentration, stored, type Ocean, type Species } from "./ocean";
const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw Error("Missing app");
app.innerHTML = `<main><header><h1>EXEGESIS | Primordial Ocean and Internal Geometry</h1><p>Experimental chemical ocean: diffusion, continuing geological supply and geometry-dependent uptake. Chemical species and rates are abstract analogues, not calibrated kinetics. Uptake does not yet yield usable energy.</p></header><div class="layout"><section class="view"><canvas id="ig-canvas" width="900" height="720" style="width:100%;height:auto;background:#071321" aria-label="Geometric cells in a dissolved chemical concentration field"></canvas><p class="hint">Color shows selected dissolved chemical concentration. Gold dots indicate geometric chord crossings, white links indicate existing intercellular bonds. No physical internal junctions, division or shedding yet.</p></section><aside><section><h2>Controls</h2><label for="ig-seed">Seed</label><input id="ig-seed" type="number" min="0" max="4294967295" value="12345"><label for="ig-mode">Population</label><select id="ig-mode"><option value="scatter">24 scattered circles</option><option value="cluster">7-circle cluster</option></select><div class="buttons"><button id="ig-reset" type="button">Restart</button><button id="ig-step" type="button">Step</button><button id="ig-run" type="button">Run</button></div><label for="ig-field">Chemical concentration</label><select id="ig-field"></select><label for="ig-circle">Inspect circle</label><select id="ig-circle"></select><label>Toggle chord between sites</label><div class="seed-row"><input id="ig-a" type="number" min="0" max="11" value="0" aria-label="First site"><input id="ig-b" type="number" min="0" max="11" value="6" aria-label="Second site"><button id="ig-mutate" type="button">Toggle</button></div><p id="ig-error" class="error" role="status"></p></section><section><h2>Diagnostics</h2><dl id="ig-stats" aria-live="polite"></dl></section></aside></div></main>`;
function el<T extends HTMLElement>(id: string): T { const e = document.getElementById(id); if (!e) throw Error(id); return e as T; }
const canvas = el<HTMLCanvasElement>("ig-canvas"), context = canvas.getContext("2d");
if (!context) throw Error("Canvas unavailable");
const p = context, selector = el<HTMLSelectElement>("ig-circle"), field = el<HTMLSelectElement>("ig-field"), stats = el<HTMLElement>("ig-stats"), error = el<HTMLElement>("ig-error"), run = el<HTMLButtonElement>("ig-run");
for (const species of SPECIES) { const o = document.createElement("option"); o.value = species; o.textContent = species; field.appendChild(o); }
let state: State = create(12345, "scatter", { capacity: 0, rate: 0 });
let ocean: Ocean = createOcean(state.circles);
let selected = state.circles[0]!.id, running = false, last = 0;
const radius = 23;
function center(c: {q: number; r: number}): [number, number] { return [450 + 43.5 * c.q, 360 + Math.sqrt(3) * 29 * (c.r + c.q / 2)]; }
function point(c: Circle, s: number): [number, number] { const [x, y] = center(c), a = s * Math.PI / 6; return [x + Math.cos(a) * radius * .88, y + Math.sin(a) * radius * .88]; }
function draw(): void {
  p.fillStyle = "#071321"; p.fillRect(0, 0, 900, 720);
  const species = field.value as Species;
  for (const cell of ocean.cells.keys()) {
    const [q, r] = cell.split(",").map(Number), value = concentration(ocean, q!, r!, species);
    const [x, y] = center({q: q!, r: r!});
    const intensity = Math.min(1, value / 2);
    p.fillStyle = `rgba(24, ${Math.round(70 + intensity * 150)}, ${Math.round(100 + intensity * 130)}, 0.6)`;
    p.beginPath(); p.arc(x, y, 24, 0, Math.PI * 2); p.fill();
  }
  const byId = new Map(state.circles.map(c => [c.id, c]));
  p.strokeStyle = "#f0f5ff"; p.lineWidth = 4;
  for (const b of state.bonds) { const a = byId.get(b.a), z = byId.get(b.b); if (!a || !z) continue; p.beginPath(); p.moveTo(...center(a)); p.lineTo(...center(z)); p.stroke(); }
  let intersections = 0, loadTotal = 0;
  for (const c of state.circles) {
    const [x, y] = center(c), nodes = intersectionCandidates(c.graph);
    intersections += nodes.length; loadTotal += structuralLoad(c.graph).total;
    p.beginPath(); p.arc(x, y, radius, 0, Math.PI * 2); p.fillStyle = c.id === selected ? "#355b79" : "#244357"; p.fill(); p.strokeStyle = c.id === selected ? "#ffdd84" : "#7094a8"; p.lineWidth = c.id === selected ? 3 : 1; p.stroke();
    p.strokeStyle = "#d0e9f4"; p.lineWidth = 1.2;
    for (const [a, b] of edgeList(c.graph)) { p.beginPath(); p.moveTo(...point(c, a)); p.lineTo(...point(c, b)); p.stroke(); }
    p.fillStyle = "#ffc857"; for (const n of nodes) { p.beginPath(); p.arc(x + n.x * radius * .88, y + n.y * radius * .88, 2.8, 0, Math.PI * 2); p.fill(); }
    p.fillStyle = "#f3f7ff"; p.font = "11px sans-serif"; p.fillText(String(c.id), x - 5, y + 4);
  }
  if (selector.options.length !== state.circles.length) selector.replaceChildren(...state.circles.map(c => { const o = document.createElement("option"); o.value = String(c.id); o.textContent = `Circle ${c.id}`; return o; }));
  const c = byId.get(selected) ?? state.circles[0]!; selector.value = String(c.id);
  const d = diagnostics(state), load = structuralLoad(c.graph);
  const rows: [string, string][] = [["Tick", String(state.tick)], ["Circles", String(state.circles.length)], ["Intercellular bonds", String(state.bonds.length)], ["Selected bonded neighbors", String(bondsOf(state, c.id).length)], ["All chord crossings", String(intersections)], ["Total diagnostic load", loadTotal.toFixed(2)], ["Selected circle", String(c.id)], ["Selected chords / crossings", `${edgeList(c.graph).length} / ${intersectionCandidates(c.graph).length}`], ["Selected load", load.total.toFixed(2)], ["Local dissolved " + species, concentration(ocean, c.q, c.r, species).toFixed(3)], ["Selected cell stored " + species, stored(ocean, c.id, species).toFixed(3)], ["Chemical inventory accounting error", massError(ocean).toExponential(2)], ["Legacy energy / material error", `${d.energyError} / ${d.materialError}`], ["Cellular energy", "Legacy initial reserves only; chemical conversion pending"]];
  stats.replaceChildren(...rows.flatMap(([k, v]) => { const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = k; dd.textContent = v; return [dt, dd]; }));
}
function advance(): void { try { step(state); stepOcean(ocean, state.circles); error.textContent = ""; } catch (e) { running = false; run.textContent = "Run"; error.textContent = String(e); } draw(); }
el<HTMLButtonElement>("ig-step").addEventListener("click", () => { running = false; run.textContent = "Run"; advance(); });
run.addEventListener("click", () => { running = !running; run.textContent = running ? "Pause" : "Run"; last = 0; });
el<HTMLButtonElement>("ig-reset").addEventListener("click", () => { const input = el<HTMLInputElement>("ig-seed"), seed = Number(input.value); if (input.value.trim() === "" || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) { error.textContent = "Invalid seed"; return; } state = create(seed, el<HTMLSelectElement>("ig-mode").value === "scatter" ? "scatter" : "cluster", { capacity: 0, rate: 0 }); ocean = createOcean(state.circles); selected = state.circles[0]!.id; running = false; run.textContent = "Run"; error.textContent = ""; draw(); });
field.addEventListener("change", draw); selector.addEventListener("change", () => { selected = Number(selector.value); draw(); });
canvas.addEventListener("click", e => { const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) * 900 / r.width, y = (e.clientY - r.top) * 720 / r.height; const c = state.circles.find(c => { const [cx, cy] = center(c); return Math.hypot(cx - x, cy - y) <= radius; }); if (c) { selected = c.id; draw(); } });
el<HTMLButtonElement>("ig-mutate").addEventListener("click", () => { const a = Number(el<HTMLInputElement>("ig-a").value), b = Number(el<HTMLInputElement>("ig-b").value); error.textContent = Number.isInteger(a) && Number.isInteger(b) && mutate(state, selected, a, b) ? "" : "Invalid sites or insufficient energy/material"; draw(); });
function frame(time: number): void { if (running && (last === 0 || time - last >= 125)) { advance(); last = time; } requestAnimationFrame(frame); }
draw(); requestAnimationFrame(frame);
