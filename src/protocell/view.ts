import { BARRIER, MAX_STEPS, SIZE, createLab, importLab, permeability, stepLab, totals, type Lab } from "./model";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");
app.innerHTML = `
  <main>
    <header><h1>Protocell / Emergent Organization Lab</h1>
      <p>Simplified mesoscopic experimental chemistry — not literal life or atomistic chemistry.</p></header>
    <div class="layout">
      <section class="view">
        <canvas id="grid" class="protocell-grid" width="32" height="32" aria-label="Chemical field; click an enclosed region to inspect"></canvas>
        <p class="hint">Click a low-amphiphile interior to inspect it. Bright amphiphile regions can act as leaky boundaries; thresholded enclosed regions are not organisms.</p>
        <h2>Lifecycle and transport history</h2>
        <canvas id="graph" class="protocell-graph" width="640" height="180" aria-label="History graph of enclosure count, enclosed area, amphiphile and transport"></canvas>
        <p class="hint">Each series independently scaled: cyan = enclosure count, gold = enclosed area, pink = amphiphile inventory, green = transport per step. Samples every 20 steps.</p>
      </section>
      <aside>
        <section><h2>Controls</h2>
          <div class="buttons"><button id="play" type="button">Pause</button><button id="step" type="button">Single step</button></div>
          <label for="seed">Seed (0–4294967295)</label>
          <div class="seed-row"><input id="seed" type="number" min="0" max="4294967295" step="1" value="12345"><button id="restart" type="button">Restart</button></div>
          <label for="speed">Steps per frame (1–4)</label><input id="speed" type="range" min="1" max="4" step="1" value="1">
          <label for="field">Display field</label>
          <select id="field"><option value="lipid">Amphiphile / boundary</option><option value="food">Food</option><option value="waste">Waste</option><option value="energy">Energy</option><option value="permeability">Permeability</option></select>
          <div class="buttons"><button id="save" type="button">Save locally</button><button id="load" type="button">Load local</button><button id="export" type="button">Export</button></div>
          <label for="import">Import snapshot (JSON)</label><input id="import" type="file" accept=".json,application/json">
          <p id="message" class="error" role="status"></p>
        </section>
        <section><h2>Accounting</h2><dl id="accounting"></dl></section>
        <section><h2>Enclosure inspection</h2><div id="inspection">Select an interior.</div></section>
        <section><h2>Topology events</h2><div id="events">No enclosure events yet.</div></section>
        <p class="disclaimer">Enclosures and their separation are geometric observations, not evidence of life or reproduction. Engulfment, atomistic chemistry and real membranes are not modeled.</p>
      </aside>
    </div>
  </main>`;

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element: ${selector}`);
  return found;
}
const grid = element<HTMLCanvasElement>("#grid");
const graph = element<HTMLCanvasElement>("#graph");
const gridContext = grid.getContext("2d");
const graphContext = graph.getContext("2d");
if (!gridContext || !graphContext) throw new Error("Canvas is not supported");
const ctx = gridContext;
const plot = graphContext;
const play = element<HTMLButtonElement>("#play");
const seed = element<HTMLInputElement>("#seed");
const speed = element<HTMLInputElement>("#speed");
const field = element<HTMLSelectElement>("#field");
const message = element<HTMLParagraphElement>("#message");
const accounting = element<HTMLDListElement>("#accounting");
const inspection = element<HTMLDivElement>("#inspection");
const events = element<HTMLDivElement>("#events");

let lab = createLab(12345);
let running = true;
let selected: number | null = null;
let lastFrame = 0;
const format = (n: number): string => n.toFixed(4);

function setRunning(value: boolean): void {
  running = value && lab.step < MAX_STEPS;
  play.textContent = running ? "Pause" : "Play";
}

function replaceLab(next: Lab): void {
  lab = next;
  seed.value = String(lab.seed);
  selected = null;
  message.textContent = "";
  setRunning(false);
  draw();
}

function draw(): void {
  const image = ctx.createImageData(SIZE, SIZE);
  const compartment = lab.compartments.find(c => c.id === selected);
  const selectedCells = new Set(compartment?.cells ?? []);
  for (let i = 0; i < SIZE * SIZE; i++) {
    let value: number;
    switch (field.value) {
      case "food": value = lab.food[i]!; break;
      case "waste": value = lab.waste[i]! * 3; break;
      case "energy": value = lab.energy[i]!; break;
      case "permeability": value = permeability(lab.lipid[i]!, lab.lipid[i]!); break;
      default: value = lab.lipid[i]!;
    }
    const brightness = Math.round(Math.min(1, Math.max(0, value)) * 255);
    image.data[i * 4] = selectedCells.has(i) ? 255 : brightness;
    image.data[i * 4 + 1] = selectedCells.has(i) ? 220 : Math.round(brightness * 0.7);
    image.data[i * 4 + 2] = selectedCells.has(i) ? 60 : 255 - Math.round(brightness * 0.5);
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);

  plot.clearRect(0, 0, graph.width, graph.height);
  const series = [
    { key: "compartments", color: "#74dfff" },
    { key: "area", color: "#ffd36a" },
    { key: "lipid", color: "#ff81bf" },
    { key: "transport", color: "#83e8a4" },
  ] as const;
  for (const { key, color } of series) {
    const max = Math.max(1e-12, ...lab.history.map(s => s[key]));
    plot.strokeStyle = color;
    plot.beginPath();
    lab.history.forEach((s, i) => {
      const x = i * (graph.width - 1) / Math.max(1, lab.history.length - 1);
      const y = graph.height - 1 - s[key] / max * (graph.height - 10);
      if (i === 0) plot.moveTo(x, y); else plot.lineTo(x, y);
    });
    plot.stroke();
  }
  const total = totals(lab);
  accounting.textContent = "";
  const entries: [string, string][] = [
    ["Step / limit", `${lab.step} / ${MAX_STEPS}`],
    ["Enclosures", String(lab.compartments.length)],
    ["Matter: current / initial", `${format(total.mass)} / ${format(lab.initialMass)}`],
    ["Matter: imported / exported", `${format(lab.massIn)} / ${format(lab.massOut)}`],
    ["Matter balance error", format(total.mass - lab.initialMass - lab.massIn + lab.massOut)],
    ["Energy: current / initial", `${format(total.energy)} / ${format(lab.initialEnergy)}`],
    ["Energy: imported / exported / consumed", `${format(lab.energyIn)} / ${format(lab.energyOut)} / ${format(lab.energyUsed)}`],
    ["Energy balance error", format(total.energy - lab.initialEnergy - lab.energyIn + lab.energyOut + lab.energyUsed)],
    ["Transport this step", format(lab.transport)],
  ];
  for (const [label, value] of entries) {
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value;
    accounting.append(dt, dd);
  }
  if (compartment) {
    const inventory = (values: number[]): string => format(compartment.cells.reduce((n, i) => n + values[i]!, 0));
    inspection.textContent = `ID ${compartment.id}; parent ${compartment.parent ?? "none"}; area ${compartment.cells.length} cells. Interior food ${inventory(lab.food)}, amphiphile ${inventory(lab.lipid)}, waste ${inventory(lab.waste)}, energy ${inventory(lab.energy)}. Boundary threshold ${BARRIER}.`;
  } else {
    inspection.textContent = selected === null ? "Select an interior." : "That enclosure is no longer present.";
  }
  events.textContent = lab.events.length ? lab.events.slice(-12).reverse().join(" ") : "No enclosure events yet.";
}

play.addEventListener("click", () => { setRunning(!running); });
element<HTMLButtonElement>("#step").addEventListener("click", () => {
  setRunning(false);
  stepLab(lab);
  if (lab.step >= MAX_STEPS) message.textContent = "Step limit reached; restart or load a snapshot.";
  draw();
});
element<HTMLButtonElement>("#restart").addEventListener("click", () => {
  try { replaceLab(createLab(Number(seed.value))); }
  catch (error) { message.textContent = error instanceof Error ? error.message : "Invalid seed."; }
});
field.addEventListener("change", draw);
grid.addEventListener("click", event => {
  const rect = grid.getBoundingClientRect();
  const x = Math.floor((event.clientX - rect.left) / rect.width * SIZE);
  const y = Math.floor((event.clientY - rect.top) / rect.height * SIZE);
  selected = lab.compartments.find(c => c.cells.includes(y * SIZE + x))?.id ?? null;
  draw();
});
element<HTMLButtonElement>("#save").addEventListener("click", () => {
  try { localStorage.setItem("exegesis-protocell-v1", JSON.stringify(lab)); message.textContent = "Snapshot saved locally."; }
  catch { message.textContent = "Could not save locally."; }
});
element<HTMLButtonElement>("#load").addEventListener("click", () => {
  try {
    const saved = localStorage.getItem("exegesis-protocell-v1");
    if (!saved) throw new Error("No local snapshot found.");
    replaceLab(importLab(saved));
  } catch (error) { message.textContent = error instanceof Error ? error.message : "Invalid snapshot."; }
});
element<HTMLButtonElement>("#export").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(lab)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `protocell-${lab.seed}-${lab.step}.json`;
  link.click();
  URL.revokeObjectURL(url);
});
element<HTMLInputElement>("#import").addEventListener("change", async event => {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error("Snapshot is too large.");
    replaceLab(importLab(await file.text()));
  } catch (error) { message.textContent = error instanceof Error ? error.message : "Invalid snapshot."; }
  input.value = "";
});

function frame(time: number): void {
  if (time - lastFrame >= 50) {
    lastFrame = time;
    if (running) {
      for (let i = 0; i < Number(speed.value) && lab.step < MAX_STEPS; i++) stepLab(lab);
      if (lab.step >= MAX_STEPS) {
        setRunning(false);
        message.textContent = "Step limit reached; restart or load a snapshot.";
      }
      draw();
    }
  }
  requestAnimationFrame(frame);
}
draw();
requestAnimationFrame(frame);
