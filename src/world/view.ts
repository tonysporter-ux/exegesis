/**
 * Genesis/ecology spectator lab -- a pure "watch" view, not a game.
 *
 * Steps the real `createBarrenGenesisWorld`/`stepGenesis` pipeline (the
 * same functions every genesis test in this project calls) and renders
 * the ACTUAL current position of every real animal and founding human on
 * a top-down grid, plus a click-to-inspect panel showing each entity's
 * real internal state (last action, lifetime action counts, hunting
 * skill, knot history length, etc.) -- all fields this project's own
 * simulation already computes, nothing added for display purposes.
 *
 * Deliberately NOT a game: there is no player-controlled entity, no
 * verbs, no input that changes simulation outcomes. This is the same
 * "step a simulation, render its real state" shape as every other lab
 * in this project (see e.g. `surface/view.ts`), just pointed at the
 * genesis/ecology/npc layer instead of the earlier physics/chemistry
 * substrate -- the first visual surface any of that layer has ever had.
 */
import {
  createBarrenGenesisWorld,
  stepGenesis,
  EPOCH_ORDER,
  type GenesisWorldState,
} from "./genesis";
import type { AnimalEntity } from "@ecology/animals";
import type { HumanoidNpc } from "@npc/humanoid";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");

app.innerHTML = `
  <main>
    <header>
      <h1>Genesis world</h1>
      <p>Real, already-computed positions of every animal and founding human on the grid -- a spectator view, not a game. Click an entity to inspect its real state.</p>
    </header>
    <div class="layout">
      <section class="view" aria-label="Genesis world grid">
        <canvas class="surface-grid" aria-label="Top-down grid of the genesis world, colored by terrain, with animals and founding humans drawn as markers"></canvas>
        <p class="hint">Click a marker to inspect that individual's real, already-computed state (action history, skills, knot events).</p>
      </section>
      <aside>
        <section>
          <h2>Controls</h2>
          <div class="buttons">
            <button id="play" type="button">Play</button>
            <button id="step" type="button">Single step</button>
          </div>
          <label for="seed">Seed (0–4294967295)</label>
          <div class="seed-row">
            <input id="seed" type="number" min="0" max="4294967295" step="1" value="404">
            <button id="reset" type="button">Reset</button>
          </div>
          <p id="error" class="error" role="status"></p>
        </section>
        <section>
          <h2>World state</h2>
          <dl id="diagnostics"></dl>
        </section>
        <section>
          <h2>Selected individual</h2>
          <dl id="inspector"><dt>Nothing selected</dt><dd>Click a marker on the grid.</dd></dl>
        </section>
        <section>
          <p class="hint">Cell color is a display convenience (wetter/warmer/greener), not a precise measurement -- read the real numbers from the panels above. Nothing here is narrated: every value shown is read directly from the running simulation.</p>
        </section>
      </aside>
    </div>
  </main>
`;

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element: ${selector}`);
  return found;
}

const canvas = element<HTMLCanvasElement>("canvas");
const context = canvas.getContext("2d");
if (!context) throw new Error("Canvas is not supported");
const ctx = context;
const seedInput = element<HTMLInputElement>("#seed");
const playButton = element<HTMLButtonElement>("#play");
const diagnostics = element<HTMLDListElement>("#diagnostics");
const inspector = element<HTMLDListElement>("#inspector");
const error = element<HTMLParagraphElement>("#error");

type Selection = { readonly kind: "animal"; readonly id: number } | { readonly kind: "npc"; readonly id: string };

let gen: GenesisWorldState;
let running = false;
let selected: Selection | null = null;
let canvasWidth = 1;
let canvasHeight = 1;
let lastStep = 0;
let animationScheduled = false;

const SPECIES_COLOR: Record<string, string> = {
  small_herbivore: "#e8d9a0",
  large_herbivore: "#b98a4d",
  predator: "#e0564b",
  hominid_forager: "#7fd68a",
  hominid_hunter: "#e0a33a",
  omnivore_forager: "#8fd6c8", // generic template, not actually spawned by this rung, kept for completeness
};
const NPC_COLOR = "#f4f7ff";

function findAnimal(id: number): AnimalEntity | undefined {
  return gen.world.animalWorld.animals.find((a) => a.id === id);
}
function findNpc(id: string): HumanoidNpc | undefined {
  return gen.world.npcs.find((h) => h.id === id);
}

function cellXY(cellIdx: number): { x: number; y: number } {
  const w = gen.world.substrate.config.width;
  return { x: cellIdx % w, y: Math.floor(cellIdx / w) };
}

function render(): void {
  const sub = gen.world.substrate;
  const { width: gw, height: gh } = sub.config;
  const cellW = canvasWidth / gw;
  const cellH = canvasHeight / gh;

  // Real per-cell leaf biomass, for a green tint -- same computation
  // `colonizeHominids`/`colonizeWildlife` already do, read-only here.
  const leafByCell = new Float64Array(sub.size);
  for (const pl of gen.world.animalWorld.plantWorld.plants) {
    if (pl.alive) leafByCell[pl.cellIdx] = leafByCell[pl.cellIdx]! + pl.leavesCarb + pl.leavesProt;
  }

  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      const water = sub.h2oSoil[i] ?? 0;
      const tempC = sub.temperatureC[i] ?? 20;
      const wetness = Math.min(1, Math.max(0, water / 20));
      const warmth = Math.min(1, Math.max(0, (tempC + 10) / 40));
      const greenness = Math.min(1, (leafByCell[i] ?? 0) / 2);
      const red = Math.round(35 + 55 * warmth + 15 * (1 - wetness));
      const green = Math.round(35 + 85 * greenness + 25 * wetness);
      const blue = Math.round(45 + 85 * wetness - 15 * warmth);
      ctx.fillStyle = `rgb(${Math.max(0, red)}, ${Math.max(0, green)}, ${Math.max(0, blue)})`;
      ctx.fillRect(x * cellW, y * cellH, Math.ceil(cellW), Math.ceil(cellH));
    }
  }

  const counts: Record<string, number> = {};
  for (const a of gen.world.animalWorld.animals) {
    if (!a.alive) continue;
    counts[a.spec.speciesId] = (counts[a.spec.speciesId] ?? 0) + 1;
    const { x, y } = cellXY(a.cellIdx);
    const isSelected = selected?.kind === "animal" && selected.id === a.id;
    ctx.fillStyle = SPECIES_COLOR[a.spec.speciesId] ?? "#999999";
    ctx.beginPath();
    ctx.arc(x * cellW + cellW / 2, y * cellH + cellH / 2, Math.max(2, Math.min(cellW, cellH) * 0.3), 0, Math.PI * 2);
    ctx.fill();
    if (isSelected) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  let npcAlive = 0;
  for (const h of gen.world.npcs) {
    if (!h.alive) continue;
    npcAlive += 1;
    const { x, y } = cellXY(h.cellIdx);
    const isSelected = selected?.kind === "npc" && selected.id === h.id;
    ctx.fillStyle = NPC_COLOR;
    ctx.beginPath();
    ctx.arc(x * cellW + cellW / 2, y * cellH + cellH / 2, Math.max(3, Math.min(cellW, cellH) * 0.42), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isSelected ? "#ffd95c" : "#101b2c";
    ctx.lineWidth = isSelected ? 2.5 : 1;
    ctx.stroke();
  }

  const epochLabel = `${gen.epoch} (${EPOCH_ORDER.indexOf(gen.epoch) + 1}/${EPOCH_ORDER.length + 1})`;
  diagnostics.innerHTML = `
    <dt>Epoch</dt><dd>${epochLabel}</dd>
    <dt>Epoch tick</dt><dd>${gen.epochTick}</dd>
    <dt>World tick</dt><dd>${sub.tick}</dd>
    <dt>Small herbivores</dt><dd>${counts.small_herbivore ?? 0}</dd>
    <dt>Large herbivores</dt><dd>${counts.large_herbivore ?? 0}</dd>
    <dt>Predators</dt><dd>${counts.predator ?? 0}</dd>
    <dt>Hominid foragers</dt><dd>${counts.hominid_forager ?? 0}</dd>
    <dt>Hominid hunters</dt><dd>${counts.hominid_hunter ?? 0}</dd>
    <dt>Founding humans (alive)</dt><dd>${npcAlive} / ${gen.world.npcs.length}</dd>
  `;

  renderInspector();
}

function renderInspector(): void {
  if (!selected) {
    inspector.innerHTML = `<dt>Nothing selected</dt><dd>Click a marker on the grid.</dd>`;
    return;
  }
  if (selected.kind === "animal") {
    const a = findAnimal(selected.id);
    if (!a) {
      inspector.innerHTML = `<dt>Gone</dt><dd>This individual is no longer tracked.</dd>`;
      return;
    }
    const topActions = Object.entries(a.actionCounts)
      .filter(([, n]) => n > 0)
      .sort(([, x], [, y]) => y - x)
      .slice(0, 4)
      .map(([k, n]) => `${k}: ${n}`)
      .join(", ");
    inspector.innerHTML = `
      <dt>Species</dt><dd>${a.spec.speciesId} (${a.spec.diet})</dd>
      <dt>Alive</dt><dd>${a.alive ? "yes" : `no${a.causeOfDeath ? ` (${a.causeOfDeath})` : ""}`}</dd>
      <dt>Age (days)</dt><dd>${a.age.toFixed(1)}</dd>
      <dt>Health</dt><dd>${a.health.toFixed(2)}</dd>
      <dt>Last action</dt><dd>${a.lastAction}</dd>
      <dt>Lifetime actions</dt><dd>${topActions || "none yet"}</dd>
      <dt>Dependents</dt><dd>${a.dependents}</dd>
    `;
    return;
  }
  const h = findNpc(selected.id);
  if (!h) {
    inspector.innerHTML = `<dt>Gone</dt><dd>This individual is no longer tracked.</dd>`;
    return;
  }
  const topActions = Object.entries(h.actionCounts)
    .filter(([, n]) => n > 0)
    .sort(([, x], [, y]) => y - x)
    .slice(0, 4)
    .map(([k, n]) => `${k}: ${n}`)
    .join(", ");
  inspector.innerHTML = `
    <dt>Human</dt><dd>#${h.numericId} (band ${h.bandId})</dd>
    <dt>Alive</dt><dd>${h.alive ? "yes" : "no"}</dd>
    <dt>Age (days)</dt><dd>${h.age.toFixed(1)}</dd>
    <dt>Health</dt><dd>${h.health.toFixed(2)}</dd>
    <dt>Hunting skill / tool mastery</dt><dd>${h.huntingSkill.toFixed(2)} / ${h.toolMastery.toFixed(2)}</dd>
    <dt>Last action</dt><dd>${h.lastAction}</dd>
    <dt>Lifetime actions</dt><dd>${topActions || "none yet"}</dd>
    <dt>Kills (small/large)</dt><dd>${h.smallKillsCount} / ${h.largeKillsCount}</dd>
    <dt>Shares given/received</dt><dd>${h.sharesGivenCount} / ${h.sharesReceivedCount}</dd>
    <dt>Dependents</dt><dd>${h.dependents}</dd>
    <dt>Knot events</dt><dd>${h.knot.events.length}</dd>
  `;
}

function resize(): void {
  const bounds = canvas.getBoundingClientRect();
  canvasWidth = bounds.width;
  canvasHeight = bounds.height;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(canvasWidth * ratio));
  canvas.height = Math.max(1, Math.round(canvasHeight * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  render();
}

function reset(): void {
  const seed = Number(seedInput.value);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    error.textContent = "Enter an unsigned 32-bit integer seed.";
    return;
  }
  running = false;
  playButton.textContent = "Play";
  selected = null;
  error.textContent = "";
  gen = createBarrenGenesisWorld({ seed });
  render();
}

playButton.addEventListener("click", () => {
  running = !running;
  playButton.textContent = running ? "Pause" : "Play";
  if (running && !animationScheduled) {
    animationScheduled = true;
    requestAnimationFrame(animate);
  }
});
element<HTMLButtonElement>("#step").addEventListener("click", () => {
  running = false;
  playButton.textContent = "Play";
  stepGenesis(gen, 1, true);
  render();
});
element<HTMLButtonElement>("#reset").addEventListener("click", reset);

canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  const { width: gw, height: gh } = gen.world.substrate.config;
  const cellW = bounds.width / gw;
  const cellH = bounds.height / gh;
  const clickX = Math.max(0, Math.min(gw - 1, Math.floor((event.clientX - bounds.left) / cellW)));
  const clickY = Math.max(0, Math.min(gh - 1, Math.floor((event.clientY - bounds.top) / cellH)));

  // Nearest living entity (by cell distance), NPCs preferred on a tie
  // since they're drawn on top and are usually what someone meant to
  // click when markers overlap.
  let best: Selection | null = null;
  let bestDist = Infinity;
  for (const h of gen.world.npcs) {
    if (!h.alive) continue;
    const { x, y } = cellXY(h.cellIdx);
    const d = Math.abs(x - clickX) + Math.abs(y - clickY);
    if (d < bestDist) {
      bestDist = d;
      best = { kind: "npc", id: h.id };
    }
  }
  for (const a of gen.world.animalWorld.animals) {
    if (!a.alive) continue;
    const { x, y } = cellXY(a.cellIdx);
    const d = Math.abs(x - clickX) + Math.abs(y - clickY);
    if (d < bestDist) {
      bestDist = d;
      best = { kind: "animal", id: a.id };
    }
  }
  if (best && bestDist <= 2) selected = best;
  render();
});

function animate(now: number): void {
  animationScheduled = false;
  if (!running) return;
  if (now - lastStep >= 150) {
    stepGenesis(gen, 1, true);
    lastStep = now;
    render();
  }
  if (running) {
    animationScheduled = true;
    requestAnimationFrame(animate);
  }
}

reset();
window.addEventListener("resize", resize);
resize();
