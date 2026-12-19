import { create, step, mutate, edgeList, diagnostics, type Circle, type State } from "./model";
import { intersectionCandidates, structuralLoad } from "./internal-geometry";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");
app.innerHTML = `<main><header><h1>EXEGESIS | Internal Geometry Lab</h1><p>Observe geometric chord crossings and structural load. Crossings are <strong>candidates only</strong>, not physical junctions. Division and shedding are not implemented.</p></header><div class="layout"><section class="view"><canvas id="ig-canvas" width="900" height="700" style="width:100%;height:auto;background:#080e19" aria-label="Internal geometry of selected circle"></canvas><p class="hint">Gold dots: chord intersections. White dots: perimeter sites. This is a diagnostic visualization, not evidence of reproduction.</p></section><aside><section><h2>Controls</h2><label for="ig-seed">Seed</label><input id="ig-seed" type="number" min="0" max="4294967295" value="12345"><label for="ig-mode">Initial arrangement</label><select id="ig-mode"><option value="cluster">Cluster</option><option value="scatter">Scatter</option></select><div class="buttons"><button id="ig-reset" type="button">Restart</button><button id="ig-step" type="button">Step</button><button id="ig-run" type="button">Run</button></div><label for="ig-circle">Inspect circle</label><select id="ig-circle"></select><label>Toggle chord between perimeter sites</label><div class="seed-row"><input id="ig-a" type="number" min="0" max="11" value="0" aria-label="First site"><input id="ig-b" type="number" min="0" max="11" value="6" aria-label="Second site"><button id="ig-mutate" type="button">Toggle</button></div><p id="ig-error" class="error" role="status"></p></section><section><h2>Diagnostics</h2><dl id="ig-stats" aria-live="polite"></dl></section></aside></div></main>`;
function get<T extends HTMLElement>(id: string): T { const e = document.getElementById(id); if (!e) throw new Error(`Missing ${id}`); return e as T; }
const canvas = get<HTMLCanvasElement>("ig-canvas");
const ctx = canvas.getContext("2d");
if (!ctx) throw new Error("Canvas unsupported");
const painter = ctx;
const selector = get<HTMLSelectElement>("ig-circle");
const stats = get<HTMLElement>("ig-stats");
const error = get<HTMLElement>("ig-error");
const run = get<HTMLButtonElement>("ig-run");
let state: State = create(12345);
let selected = state.circles[0]!.id;
let running = false;
let last = 0;
function chosen(): Circle { return state.circles.find(c => c.id === selected) ?? state.circles[0]!; }
function point(site: number): [number, number] { const a = site * Math.PI / 6; return [450 + Math.cos(a) * 255, 350 + Math.sin(a) * 255]; }
function render(): void {
  painter.clearRect(0, 0, canvas.width, canvas.height);
  const c = chosen();
  const nodes = intersectionCandidates(c.graph);
  const load = structuralLoad(c.graph);
  painter.strokeStyle = "#58708d"; painter.lineWidth = 3; painter.beginPath(); painter.arc(450, 350, 255, 0, Math.PI * 2); painter.stroke();
  painter.strokeStyle = "#c8e4f5"; painter.lineWidth = 2;
  for (const [a,b] of edgeList(c.graph)) { painter.beginPath(); painter.moveTo(...point(a)); painter.lineTo(...point(b)); painter.stroke(); }
  for (let i=0;i<12;i++) { const [x,y]=point(i); painter.fillStyle="#e9f5ff"; painter.beginPath(); painter.arc(x,y,5,0,Math.PI*2); painter.fill(); painter.fillStyle="#c8e4f5"; painter.font="17px sans-serif"; painter.fillText(String(i),x+10,y-10); }
  for (const n of nodes) { painter.fillStyle="#ffc857"; painter.beginPath(); painter.arc(450+n.x*255,350+n.y*255,7,0,Math.PI*2); painter.fill(); }
  selector.replaceChildren(...state.circles.map(c => { const option = document.createElement("option"); option.value=String(c.id); option.textContent=`Circle ${c.id}`; return option; }));
  selector.value=String(c.id);
  const d=diagnostics(state);
  const fields: [string,string][] = [["Tick",String(state.tick)],["Circle",String(c.id)],["Chords",String(edgeList(c.graph).length)],["Crossing candidates",String(nodes.length)],["Chord length",load.chordLength.toFixed(3)],["Estimated maintenance",load.maintenance.toFixed(3)],["Estimated crowding",load.crowding.toFixed(3)],["Total diagnostic load",load.total.toFixed(3)],["Circle energy / reserve",`${c.energy} / ${c.reserve}`],["Energy / material error",`${d.energyError} / ${d.materialError}`]];
  stats.replaceChildren(...fields.flatMap(([label,value]) => { const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=label;dd.textContent=value;return [dt,dd]; }));
}
get<HTMLButtonElement>("ig-step").addEventListener("click",()=>{ running=false;run.textContent="Run";step(state);render(); });
get<HTMLButtonElement>("ig-run").addEventListener("click",()=>{running=!running;run.textContent=running?"Pause":"Run";});
get<HTMLButtonElement>("ig-reset").addEventListener("click",()=>{ const input=get<HTMLInputElement>("ig-seed"); const seed=Number(input.value);if(input.value.trim()===""||!Number.isInteger(seed)||seed<0||seed>0xffffffff){error.textContent="Enter a valid unsigned integer seed.";return;} state=create(seed,get<HTMLSelectElement>("ig-mode").value==="scatter"?"scatter":"cluster");selected=state.circles[0]!.id;running=false;run.textContent="Run";error.textContent="";render();});
selector.addEventListener("change",()=>{selected=Number(selector.value);render();});
get<HTMLButtonElement>("ig-mutate").addEventListener("click",()=>{const a=Number(get<HTMLInputElement>("ig-a").value),b=Number(get<HTMLInputElement>("ig-b").value);if(!Number.isInteger(a)||!Number.isInteger(b)||!mutate(state,selected,a,b)){error.textContent="Invalid sites or insufficient energy/material.";}else{error.textContent="";}render();});
function frame(time:number):void {if(running&&time-last>=125){step(state);render();last=time;}requestAnimationFrame(frame);}
render();requestAnimationFrame(frame);
