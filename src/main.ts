import { createLab, diagnostics, stepLab } from "./physics/cloud-lab";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app element");
app.innerHTML = `
<style>
  *{box-sizing:border-box}body{margin:0;background:#070d19;color:#e7efff;font:15px system-ui,sans-serif}
  #app{max-width:1160px;margin:0 auto;padding:18px}h1{margin:0 0 6px;font-size:27px;letter-spacing:.04em}
  .sub{color:#adbed8;margin:0 0 16px}.layout{display:grid;grid-template-columns:minmax(0,1fr) 265px;gap:15px}
  canvas{width:100%;height:auto;aspect-ratio:1.6;background:#050b16;border:1px solid #293952;border-radius:12px;display:block}
  aside{background:#101c30;border:1px solid #2b3c54;border-radius:12px;padding:15px}label{display:block;margin:12px 0 4px;color:#cddaf0}
  input,select,button{font:inherit}input,select{width:100%;padding:7px;background:#071224;color:#fff;border:1px solid #51637e;border-radius:5px}
  .row{display:flex;gap:8px;margin-top:15px;flex-wrap:wrap}button{border:1px solid #6582a8;background:#1d3552;color:#fff;padding:8px 12px;border-radius:6px;cursor:pointer}
  button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #a4d9ff}button:hover{background:#31547c}
  #metrics{white-space:pre-line;line-height:1.75;font-variant-numeric:tabular-nums;color:#bed4f1;font-size:13px}
  .note{color:#a5b5cc;font-size:13px;line-height:1.55}#error{color:#ffbfac;min-height:1.3em}
  @media(max-width:720px){.layout{grid-template-columns:1fr}}
</style>
<h1>EXEGESIS · Physical Substrate Lab</h1>
<p class="sub">Two particulate clouds, one causal system. No event rolls or scripted formations.</p>
<div class="layout"><section><canvas id="scene" width="960" height="600" aria-label="Projection of evolving three-dimensional particle clouds"></canvas>
<p class="note">Orange and cyan distinguish the two starting clouds. Colors indicate origin, not chemistry. This is a 3D simulation projected to 2D. Zoom adjusts the view, not the physics.</p></section>
<aside><strong>Experiment controls</strong><label for="seed">Initial seed</label><input id="seed" type="number" step="1" value="12345" />
<label for="count">Particles</label><select id="count"><option>40</option><option selected>160</option><option>240</option><option>400</option></select>
<label for="zoom">View zoom</label><input id="zoom" type="range" min="30" max="130" value="65" />
<label for="speed">Steps per frame</label><input id="speed" type="range" min="1" max="8" value="2" />
<div class="row"><button id="toggle" type="button">Pause</button><button id="single" type="button">Step</button><button id="reset" type="button">Reset</button></div>
<p id="error" role="status"></p><hr><strong>Physical diagnostics</strong><p id="metrics" aria-live="off"></p>
<p class="note">Dimensionless Newtonian gravity, softened at short range, with elastic contact repulsion and a fixed velocity-Verlet step. No gas pressure, radiative cooling, magnetic fields, or star formation yet.</p>
</aside></div>`;

const canvas = document.querySelector<HTMLCanvasElement>("#scene")!;
const ctx = canvas.getContext("2d")!;
const seedInput = document.querySelector<HTMLInputElement>("#seed")!;
const countInput = document.querySelector<HTMLSelectElement>("#count")!;
const zoomInput = document.querySelector<HTMLInputElement>("#zoom")!;
const speedInput = document.querySelector<HTMLInputElement>("#speed")!;
const toggle = document.querySelector<HTMLButtonElement>("#toggle")!;
const metrics = document.querySelector<HTMLElement>("#metrics")!;
const error = document.querySelector<HTMLElement>("#error")!;
let lab = createLab();
let running = true;
let baseline = diagnostics(lab).energy;

function reset() {
  const seed = Number(seedInput.value), count = Number(countInput.value);
  try { lab = createLab(seed, count); baseline = diagnostics(lab).energy; error.textContent = ""; draw(); }
  catch (e) { error.textContent = e instanceof Error ? e.message : "Invalid configuration"; }
}
function draw() {
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = "#050b16"; ctx.fillRect(0, 0, w, h);
  const scale = Number(zoomInput.value);
  // Rotated orthographic view separates depth without changing underlying positions.
  const angle = 0.35;
  const projected = lab.particles.map(p => {
    const x = Math.cos(angle) * p.x - Math.sin(angle) * p.z;
    const z = Math.sin(angle) * p.x + Math.cos(angle) * p.z;
    return { x: w / 2 + x * scale, y: h / 2 - (p.y * 0.92 + z * 0.18) * scale, z, cloud: p.cloud, radius: p.radius };
  }).sort((a,b) => a.z - b.z);
  for (const p of projected) {
    const r = Math.max(2, p.radius * scale * 0.65);
    const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.6);
    glow.addColorStop(0, p.cloud === 0 ? "#ffcb84" : "#a0efff");
    glow.addColorStop(0.3, p.cloud === 0 ? "#f78a43" : "#40bcda");
    glow.addColorStop(1, "#050b1600");
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(p.x,p.y,r*2.6,0,Math.PI*2);ctx.fill();
  }
  const d = diagnostics(lab);
  const drift = Math.abs(baseline) > 1e-12 ? (d.energy - baseline) / Math.abs(baseline) : d.energy - baseline;
  metrics.textContent = `Steps: ${lab.tick}\nTime: ${lab.time.toFixed(3)}\nParticles: ${lab.particles.length}\nMass: ${d.mass.toFixed(6)}\nTotal energy: ${d.energy.toFixed(6)}\nEnergy drift: ${(100 * drift).toFixed(4)}%\nMomentum: ${d.momentum.map(v => v.toExponential(2)).join(", ")}`;
}
function animate() {
  if (running) stepLab(lab, Number(speedInput.value));
  draw(); requestAnimationFrame(animate);
}
toggle.addEventListener("click", () => { running = !running; toggle.textContent = running ? "Pause" : "Play"; });
document.querySelector<HTMLButtonElement>("#single")!.addEventListener("click", () => { running = false; toggle.textContent = "Play"; stepLab(lab); draw(); });
document.querySelector<HTMLButtonElement>("#reset")!.addEventListener("click", reset);
reset(); requestAnimationFrame(animate);
