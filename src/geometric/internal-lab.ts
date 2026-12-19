import { AREA_RADIUS, DIRS, bondsOf, create, diagnostics, edgeList, mutate, step, type Circle, type State } from "./model";
import { intersectionCandidates, structuralLoad } from "./internal-geometry";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");
app.innerHTML = `<main><header><h1>EXEGESIS | Internal Geometry Lab</h1><p>Multi-circle geometric chemistry with a <strong>provisional aqueous field</strong>. Blue/teal shading is illustrative, not yet a chemical solver. White links show real existing intercellular bonds and energy transfer follows the existing model. Gold intersections remain geometric candidates, not physical nodes.</p></header><div class="layout"><section class="view"><canvas id="ig-canvas" width="900" height="720" style="width:100%;height:auto;background:#071c30" aria-label="Multiple circles, internal chord crossings and intercellular bonds"></canvas><p class="hint">Click a circle to inspect it. Gold dots = chord crossings; bright white links = intercellular bonds; cyan background = provisional aqueous gradient. No new chemical reactions, division or shedding are simulated yet.</p></section><aside><section><h2>Controls</h2><label for="ig-seed">Seed</label><input id="ig-seed" type="number" min="0" max="4294967295" value="12345"><label for="ig-mode">Population</label><select id="ig-mode"><option value="scatter" selected>24 scattered circles</option><option value="cluster">7-circle cluster</option></select><div class="buttons"><button id="ig-reset" type="button">Restart</button><button id="ig-step" type="button">Step</button><button id="ig-run" type="button">Run</button></div><label for="ig-field">Provisional background</label><select id="ig-field"><option value="gradient">Aqueous gradient (visual only)</option><option value="plain">Plain dark background</option></select><label for="ig-circle">Inspect circle</label><select id="ig-circle"></select><label>Toggle chord between perimeter sites</label><div class="seed-row"><input id="ig-a" type="number" min="0" max="11" value="0" aria-label="First site"><input id="ig-b" type="number" min="0" max="11" value="6" aria-label="Second site"><button id="ig-mutate" type="button">Toggle</button></div><p id="ig-error" class="error" role="status"></p></section><section><h2>Diagnostics</h2><dl id="ig-stats" aria-live="polite"></dl></section></aside></div></main>`;
function get<T extends HTMLElement>(id: string): T { const e = document.getElementById(id); if (!e) throw new Error(`Missing ${id}`); return e as T; }
const canvas = get<HTMLCanvasElement>("ig-canvas");
const context = canvas.getContext("2d");
if (!context) throw new Error("Canvas unsupported");
const ctx = context;
const selector = get<HTMLSelectElement>("ig-circle");
const stats = get<HTMLElement>("ig-stats");
const error = get<HTMLElement>("ig-error");
const run = get<HTMLButtonElement>("ig-run");
let state: State = create(12345, "scatter");
let selected = state.circles[0]!.id;
let running = false;
let last = 0;
const scale = 29;
const radius = 23;
function position(c: {q:number;r:number}): [number,number] { return [450 + 1.5 * scale * c.q, 360 + Math.sqrt(3) * scale * (c.r + c.q / 2)]; }
function sitePoint(c: Circle, site: number): [number,number] { const [x,y]=position(c); const angle=site*Math.PI/6; return [x+Math.cos(angle)*radius*.88,y+Math.sin(angle)*radius*.88]; }
function chosen(): Circle { return state.circles.find(c => c.id === selected) ?? state.circles[0]!; }
function background(): void {
  ctx.fillStyle="#071321";ctx.fillRect(0,0,canvas.width,canvas.height);
  if(get<HTMLSelectElement>("ig-field").value==="plain") return;
  const gradient=ctx.createLinearGradient(0,0,canvas.width,canvas.height);
  gradient.addColorStop(0,"#063d55");gradient.addColorStop(.5,"#0a3348");gradient.addColorStop(1,"#11243c");
  ctx.fillStyle=gradient;ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.strokeStyle="rgba(128,221,233,.08)";ctx.lineWidth=1;
  for(let y=20;y<canvas.height;y+=36){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(canvas.width,y);ctx.stroke();}
}
function render(): void {
  background();
  const byId=new Map(state.circles.map(c=>[c.id,c]));
  const d=diagnostics(state);
  ctx.strokeStyle="rgba(241,247,255,.85)";ctx.lineWidth=4;
  for(const b of state.bonds){const a=byId.get(b.a),z=byId.get(b.b);if(!a||!z)continue;ctx.beginPath();ctx.moveTo(...position(a));ctx.lineTo(...position(z));ctx.stroke();}
  let totalCandidates=0,totalLoad=0;
  for(const c of state.circles){
    const [x,y]=position(c),nodes=intersectionCandidates(c.graph),load=structuralLoad(c.graph);
    totalCandidates+=nodes.length;totalLoad+=load.total;
    ctx.fillStyle=c.id===selected?"#304c68":"#203c52";ctx.strokeStyle=c.id===selected?"#fff2b1":"#6b92a7";ctx.lineWidth=c.id===selected?3:1;
    ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fill();ctx.stroke();
    ctx.strokeStyle="#b7dff1";ctx.lineWidth=1.2;
    for(const [a,b] of edgeList(c.graph)){ctx.beginPath();ctx.moveTo(...sitePoint(c,a));ctx.lineTo(...sitePoint(c,b));ctx.stroke();}
    for(const n of nodes){ctx.fillStyle="#ffc857";ctx.beginPath();ctx.arc(x+n.x*radius*.88,y+n.y*radius*.88,2.7,0,Math.PI*2);ctx.fill();}
    ctx.fillStyle="#d6eaf5";ctx.font="11px sans-serif";ctx.fillText(String(c.id),x-4,y+4);
  }
  const c=chosen(),nodes=intersectionCandidates(c.graph),load=structuralLoad(c.graph);
  if(selector.options.length!==state.circles.length){selector.replaceChildren(...state.circles.map(item=>{const o=document.createElement("option");o.value=String(item.id);o.textContent=`Circle ${item.id}`;return o;}));}
  selector.value=String(c.id);
  const fields: [string,string][] = [["Tick",String(state.tick)],["Population",String(state.circles.length)],["Intercellular bonds",String(state.bonds.length)],["Bonded neighbors of selection",String(bondsOf(state,c.id).length)],["All intersection candidates",String(totalCandidates)],["Total structural load (diagnostic)",totalLoad.toFixed(2)],["Selected circle",String(c.id)],["Selected chords / crossings",`${edgeList(c.graph).length} / ${nodes.length}`],["Selected structural load",load.total.toFixed(2)],["Selected energy / reserve",`${c.energy} / ${c.reserve}`],["Energy / material conservation error",`${d.energyError} / ${d.materialError}`],["Field chemistry", "Not yet coupled to simulation"]];
  stats.replaceChildren(...fields.flatMap(([label,value])=>{const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=label;dd.textContent=value;return [dt,dd];}));
}
function advance(): void {try{step(state);error.textContent="";}catch(e){running=false;run.textContent="Run";error.textContent=e instanceof Error?e.message:String(e);}render();}
get<HTMLButtonElement>("ig-step").addEventListener("click",()=>{running=false;run.textContent="Run";advance();});
get<HTMLButtonElement>("ig-run").addEventListener("click",()=>{running=!running;run.textContent=running?"Pause":"Run";last=0;});
get<HTMLButtonElement>("ig-reset").addEventListener("click",()=>{const input=get<HTMLInputElement>("ig-seed"),seed=Number(input.value);if(input.value.trim()===""||!Number.isInteger(seed)||seed<0||seed>0xffffffff){error.textContent="Enter a valid unsigned integer seed.";return;}state=create(seed,get<HTMLSelectElement>("ig-mode").value==="scatter"?"scatter":"cluster");selected=state.circles[0]!.id;running=false;run.textContent="Run";error.textContent="";render();});
get<HTMLSelectElement>("ig-field").addEventListener("change",render);
selector.addEventListener("change",()=>{selected=Number(selector.value);render();});
canvas.addEventListener("click",e=>{const box=canvas.getBoundingClientRect();const x=(e.clientX-box.left)*canvas.width/box.width,y=(e.clientY-box.top)*canvas.height/box.height;const c=state.circles.find(c=>{const [cx,cy]=position(c);return Math.hypot(cx-x,cy-y)<=radius;});if(c){selected=c.id;render();}});
get<HTMLButtonElement>("ig-mutate").addEventListener("click",()=>{const a=Number(get<HTMLInputElement>("ig-a").value),b=Number(get<HTMLInputElement>("ig-b").value);error.textContent=Number.isInteger(a)&&Number.isInteger(b)&&mutate(state,selected,a,b)?"":"Invalid sites or insufficient energy/material.";render();});
function frame(time:number):void{if(running&&(last===0||time-last>=125)){advance();last=time;}requestAnimationFrame(frame);}
render();requestAnimationFrame(frame);
