/**
 * Genesis/ecology spectator lab -- a pure "watch" view, not a game.
 *
 * Steps the real `createBarrenGenesisWorld`/`stepGenesis` pipeline (the
 * same functions every genesis test in this project calls) and renders
 * the ACTUAL current position of every real animal and founding human on
 * an isometric grid, plus a click-to-inspect panel showing each entity's
 * real internal state (last action, lifetime action counts, hunting
 * skill, knot history length, etc.) -- all fields this project's own
 * simulation already computes, nothing added for display purposes.
 *
 * The isometric projection itself lives in `./isometric.ts` (pure
 * geometry, unit-tested there) -- this file only decides WHAT to draw
 * and WHERE in grid space, not the screen-space math. Tile height comes
 * from this project's own real `geology.elevation` field, normalized to
 * whatever elevation range is actually visible in the current viewport.
 * Terrain color is still the same display convenience as before
 * (h2oSoil/temperatureC/leaf-biomass), just painted onto diamonds
 * instead of squares. Animals, founding humans, and structures are drawn
 * as small procedurally-built shapes (no external art assets) -- stated
 * plainly as placeholders: they're built with the same anchor/compositing
 * convention (ground-contact point, species/material-keyed coloring)
 * that real sprite art would need, so if real segmented art is supplied
 * later it drops into the same slots rather than requiring a rewrite.
 *
 * "Skip to founding" fast-forwards (no rendering, no animation delay)
 * until `gen.epoch === "E4_HUMANITY"`, then zooms the viewport to a
 * window centered on the founding band so individual humans are big
 * enough to actually watch, rather than making someone sit through
 * E0-E3B at playback speed first. The "recent interactions" feed
 * surfaces real recorded events (`windfall-shared`, `hunt-success`,
 * `component-placed`) -- this project's own existing "manipulating the
 * environment" and "interacting with each other" data, not anything
 * invented for this view.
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
import { computeIsoProjection, isoDepth, projectIso, unprojectIso, type IsoProjection } from "./isometric";
import type { AnimalEntity } from "@ecology/animals";
import type { HumanoidNpc } from "@npc/humanoid";
import type { KnotEvent } from "@core/types";
import type { BuildingMaterial, StructureSite } from "./construction";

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
        <canvas class="surface-grid" aria-label="Isometric view of the genesis world, colored by terrain with real elevation, with animals, founding humans and built structures drawn as markers"></canvas>
        <p class="hint">Click a marker to inspect that individual's real, already-computed state (action history, skills, knot events).</p>
      </section>
      <aside>
        <section>
          <h2>Controls</h2>
          <div class="buttons">
            <button id="play" type="button">Play</button>
            <button id="step" type="button">Single step</button>
          </div>
          <label for="speed">Speed</label>
          <select id="speed">
            <option value="400">Slow</option>
            <option value="150" selected>Normal</option>
            <option value="40">Fast</option>
          </select>
          <div class="buttons">
            <button id="skip-founding" type="button">Skip to founding</button>
          </div>
          <label for="seed">Seed (0–4294967295)</label>
          <div class="seed-row">
            <input id="seed" type="number" min="0" max="4294967295" step="1" value="404">
            <button id="reset" type="button">Reset</button>
          </div>
          <p id="error" class="error" role="status"></p>
        </section>
        <section>
          <h2>View</h2>
          <label><input id="follow" type="checkbox"> Zoom on founding humans</label>
          <label for="radius">Zoom radius (cells) <span id="radius-value"></span></label>
          <input id="radius" type="range" min="3" max="15" step="1" value="9">
        </section>
        <section>
          <h2>World state</h2>
          <dl id="diagnostics"></dl>
        </section>
        <section>
          <h2>Recent interactions</h2>
          <ul id="feed" class="feed"></ul>
        </section>
        <section>
          <h2>Selected individual</h2>
          <dl id="inspector"><dt>Nothing selected</dt><dd>Click a marker on the grid.</dd></dl>
        </section>
        <section>
          <p class="hint">Tile color is a display convenience (wetter/warmer/greener); tile height comes from this world's real elevation data, normalized to what's currently visible. Blocky markers are real built structures (hearths, walls, etc.) -- their shapes are simple placeholders, not finished art. Nothing here is narrated: every value shown is read directly from the running simulation.</p>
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
const speedSelect = element<HTMLSelectElement>("#speed");
const followCheckbox = element<HTMLInputElement>("#follow");
const radiusInput = element<HTMLInputElement>("#radius");
const radiusValue = element<HTMLSpanElement>("#radius-value");
const diagnostics = element<HTMLDListElement>("#diagnostics");
const inspector = element<HTMLDListElement>("#inspector");
const feed = element<HTMLUListElement>("#feed");
const error = element<HTMLParagraphElement>("#error");

type Selection = { readonly kind: "animal"; readonly id: number } | { readonly kind: "npc"; readonly id: string };
interface Viewport {
  readonly x0: number;
  readonly y0: number;
  readonly w: number;
  readonly h: number;
}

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
const NPC_BODY_COLOR = "#dfe7f5";
const NPC_HEAD_COLOR = "#caa27a";
// Real BuildingMaterial values (construction.ts) mapped to a representative
// display color -- a stated convention, not a measurement.
const MATERIAL_COLOR: Record<BuildingMaterial, string> = {
  wood: "#8a6238",
  fiber: "#b7a15c",
  stone: "#8a8f98",
  clay: "#a2654a",
  hide: "#c9a888",
};

function findAnimal(id: number): AnimalEntity | undefined {
  return gen.world.animalWorld.animals.find((a) => a.id === id);
}
function findNpc(id: string): HumanoidNpc | undefined {
  return gen.world.npcs.find((h) => h.id === id);
}

function gridSize(): { w: number; h: number } {
  const { width, height } = gen.world.substrate.config;
  return { w: width, h: height };
}
function cellXY(cellIdx: number): { x: number; y: number } {
  const { w } = gridSize();
  return { x: cellIdx % w, y: Math.floor(cellIdx / w) };
}

/** Whole-world viewport, or a window centered on the alive founding
 * band's real centroid when "Zoom on founding humans" is checked --
 * clamped so the window never runs off the real grid edges. Falls back
 * to the whole world if nobody is alive to center on. */
function getViewport(): Viewport {
  const { w: gw, h: gh } = gridSize();
  if (!followCheckbox.checked) return { x0: 0, y0: 0, w: gw, h: gh };
  const alive = gen.world.npcs.filter((h) => h.alive);
  if (alive.length === 0) return { x0: 0, y0: 0, w: gw, h: gh };
  let sx = 0;
  let sy = 0;
  for (const h of alive) {
    const { x, y } = cellXY(h.cellIdx);
    sx += x;
    sy += y;
  }
  const cx = Math.round(sx / alive.length);
  const cy = Math.round(sy / alive.length);
  const r = Number(radiusInput.value);
  const win = Math.min(gw, gh, 2 * r + 1);
  const x0 = Math.max(0, Math.min(gw - win, cx - Math.floor(win / 2)));
  const y0 = Math.max(0, Math.min(gh - win, cy - Math.floor(win / 2)));
  return { x0, y0, w: win, h: win };
}

/** A representative material for a built structure -- the most
 * recently placed real component's material, since that's the one
 * actually visible on top. Falls back to "wood" only for the
 * pathological case of a site with zero components (shouldn't happen
 * in practice; every site is created by placing one). */
function representativeMaterial(site: StructureSite): BuildingMaterial {
  const last = site.components[site.components.length - 1];
  return last?.material ?? "wood";
}

type DrawFn = () => void;
interface Drawable {
  readonly depth: number;
  readonly draw: DrawFn;
}

function render(): void {
  const sub = gen.world.substrate;
  const vp = getViewport();
  const gw = gridSize().w;
  const proj = computeIsoProjection(vp.w, vp.h, canvasWidth, canvasHeight);

  // Real per-cell leaf biomass, for a green tint -- same computation
  // `colonizeHominids`/`colonizeWildlife` already do, read-only here.
  const leafByCell = new Float64Array(sub.size);
  for (const pl of gen.world.animalWorld.plantWorld.plants) {
    if (pl.alive) leafByCell[pl.cellIdx] = leafByCell[pl.cellIdx]! + pl.leavesCarb + pl.leavesProt;
  }

  // Normalize the real elevation range to whatever's actually visible in
  // this viewport (not the whole grid), so a zoomed-in view still shows
  // local relief instead of flattening out near a world-wide mean.
  let elevMin = Infinity;
  let elevMax = -Infinity;
  for (let y = vp.y0; y < vp.y0 + vp.h; y++) {
    for (let x = vp.x0; x < vp.x0 + vp.w; x++) {
      const e = gen.geology.elevation[y * gw + x] ?? 0;
      if (e < elevMin) elevMin = e;
      if (e > elevMax) elevMax = e;
    }
  }
  const elevRange = elevMax - elevMin || 1;
  function elevationFracAt(cellIdx: number): number {
    const e = gen.geology.elevation[cellIdx] ?? elevMin;
    return (e - elevMin) / elevRange;
  }

  ctx.clearRect(0, 0, canvasWidth, canvasHeight);

  const drawables: Drawable[] = [];

  for (let y = vp.y0; y < vp.y0 + vp.h; y++) {
    for (let x = vp.x0; x < vp.x0 + vp.w; x++) {
      const lx = x - vp.x0;
      const ly = y - vp.y0;
      const i = y * gw + x;
      const water = sub.h2oSoil[i] ?? 0;
      const tempC = sub.temperatureC[i] ?? 20;
      const wetness = Math.min(1, Math.max(0, water / 20));
      const warmth = Math.min(1, Math.max(0, (tempC + 10) / 40));
      const greenness = Math.min(1, (leafByCell[i] ?? 0) / 2);
      const red = Math.max(0, Math.round(35 + 55 * warmth + 15 * (1 - wetness)));
      const green = Math.max(0, Math.round(35 + 85 * greenness + 25 * wetness));
      const blue = Math.max(0, Math.round(45 + 85 * wetness - 15 * warmth));
      const elevationFrac = elevationFracAt(i);
      // Tiles are drawn fractionally "before" entities/structures at the
      // same depth so a creature standing on a tile overdraws it.
      drawables.push({
        depth: isoDepth(lx, ly) - 0.4,
        draw: () => drawTerrainTile(lx, ly, elevationFrac, proj, red, green, blue),
      });
    }
  }

  // Real built structures (hearths, walls, wells, etc.) -- `gen.structures`
  // is keyed by cellIdx; block size/height scales with real component
  // count, material color comes from the real most-recently-placed
  // component.
  for (const [cellIdx, site] of gen.structures) {
    const { x, y } = cellXY(cellIdx);
    if (x < vp.x0 || x >= vp.x0 + vp.w || y < vp.y0 || y >= vp.y0 + vp.h) continue;
    const lx = x - vp.x0;
    const ly = y - vp.y0;
    const elevationFrac = elevationFracAt(cellIdx);
    const material = representativeMaterial(site);
    const scale = Math.min(1, site.components.length / 6);
    const hasRoof = site.roofStyle !== "none";
    drawables.push({
      depth: isoDepth(lx, ly) - 0.1,
      draw: () => drawStructure(lx, ly, elevationFrac, proj, material, scale, hasRoof),
    });
  }

  const counts: Record<string, number> = {};
  for (const a of gen.world.animalWorld.animals) {
    if (!a.alive) continue;
    counts[a.spec.speciesId] = (counts[a.spec.speciesId] ?? 0) + 1;
    const { x, y } = cellXY(a.cellIdx);
    if (x < vp.x0 || x >= vp.x0 + vp.w || y < vp.y0 || y >= vp.y0 + vp.h) continue;
    const lx = x - vp.x0;
    const ly = y - vp.y0;
    const elevationFrac = elevationFracAt(a.cellIdx);
    const isSelected = selected?.kind === "animal" && selected.id === a.id;
    const color = SPECIES_COLOR[a.spec.speciesId] ?? "#999999";
    const moving = a.lastAction === "MOVE";
    drawables.push({
      depth: isoDepth(lx, ly) + 0.2,
      draw: () => drawCreature(lx, ly, elevationFrac, proj, color, "#d8d2c0", a.id, moving, isSelected, 1),
    });
  }

  let npcAlive = 0;
  for (const h of gen.world.npcs) {
    if (!h.alive) continue;
    npcAlive += 1;
    const { x, y } = cellXY(h.cellIdx);
    if (x < vp.x0 || x >= vp.x0 + vp.w || y < vp.y0 || y >= vp.y0 + vp.h) continue;
    const lx = x - vp.x0;
    const ly = y - vp.y0;
    const elevationFrac = elevationFracAt(h.cellIdx);
    const isSelected = selected?.kind === "npc" && selected.id === h.id;
    const moving = h.lastAction === "MOVE";
    drawables.push({
      depth: isoDepth(lx, ly) + 0.3,
      draw: () => drawCreature(lx, ly, elevationFrac, proj, NPC_BODY_COLOR, NPC_HEAD_COLOR, h.numericId, moving, isSelected, 1.25),
    });
  }

  drawables.sort((a, b) => a.depth - b.depth);
  for (const d of drawables) d.draw();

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
    <dt>Structures</dt><dd>${gen.structures.size}</dd>
  `;
  radiusValue.textContent = radiusInput.value;

  renderFeed();
  renderInspector();
}

/** A single isometric terrain tile: a flat-shaded top diamond at its
 * real elevation, plus a darker "skirt" below its two front-facing edges
 * so raised ground reads as raised rather than just a color change
 * (the skirt's height is exactly how far this tile's real elevation
 * sits above the lowest real elevation currently visible). */
function drawTerrainTile(
  lx: number,
  ly: number,
  elevationFrac: number,
  proj: IsoProjection,
  red: number,
  green: number,
  blue: number,
): void {
  const { x: cx, y: cy } = projectIso(lx, ly, elevationFrac, proj);
  const hw = proj.tileW / 2;
  const hh = proj.tileH / 2;
  const top = { x: cx, y: cy - hh };
  const right = { x: cx + hw, y: cy };
  const bottom = { x: cx, y: cy + hh };
  const left = { x: cx - hw, y: cy };

  const skirtH = Math.max(0, elevationFrac * proj.maxElevationPx);
  if (skirtH > 0.5) {
    ctx.fillStyle = `rgb(${Math.round(red * 0.55)}, ${Math.round(green * 0.55)}, ${Math.round(blue * 0.55)})`;
    ctx.beginPath();
    ctx.moveTo(right.x, right.y);
    ctx.lineTo(bottom.x, bottom.y);
    ctx.lineTo(bottom.x, bottom.y + skirtH);
    ctx.lineTo(right.x, right.y + skirtH);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = `rgb(${red}, ${green}, ${blue})`;
  ctx.beginPath();
  ctx.moveTo(top.x, top.y);
  ctx.lineTo(right.x, right.y);
  ctx.lineTo(bottom.x, bottom.y);
  ctx.lineTo(left.x, left.y);
  ctx.closePath();
  ctx.fill();
}

/** A real built structure drawn as a simple iso block -- a stated
 * placeholder shape, not finished art: a small top diamond, two darker
 * side faces for a block of fixed real-material color, and a triangular
 * cap when the site's real `roofStyle` isn't "none". Height/footprint
 * scale with the real component count (more components = a bigger,
 * taller block), capped at the tile's own footprint. */
function drawStructure(
  lx: number,
  ly: number,
  elevationFrac: number,
  proj: IsoProjection,
  material: BuildingMaterial,
  scale: number,
  hasRoof: boolean,
): void {
  const { x: cx, y: cy } = projectIso(lx, ly, elevationFrac, proj);
  const footprint = 0.45 + 0.25 * scale;
  const hw = (proj.tileW / 2) * footprint;
  const hh = (proj.tileH / 2) * footprint;
  const blockH = proj.tileH * (0.8 + 0.8 * scale);
  const color = MATERIAL_COLOR[material];

  const top = { x: cx, y: cy - hh - blockH };
  const right = { x: cx + hw, y: cy - blockH };
  const bottom = { x: cx, y: cy + hh - blockH };
  const left = { x: cx - hw, y: cy - blockH };

  // Darker side faces (right-facing and front-facing), for a 3D block.
  ctx.fillStyle = shade(color, 0.6);
  ctx.beginPath();
  ctx.moveTo(right.x, right.y);
  ctx.lineTo(bottom.x, bottom.y);
  ctx.lineTo(bottom.x, cy + hh);
  ctx.lineTo(right.x, cy);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = shade(color, 0.75);
  ctx.beginPath();
  ctx.moveTo(left.x, left.y);
  ctx.lineTo(bottom.x, bottom.y);
  ctx.lineTo(bottom.x, cy + hh);
  ctx.lineTo(left.x, cy);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(top.x, top.y);
  ctx.lineTo(right.x, right.y);
  ctx.lineTo(bottom.x, bottom.y);
  ctx.lineTo(left.x, left.y);
  ctx.closePath();
  ctx.fill();

  if (hasRoof) {
    ctx.fillStyle = "#6b4530";
    ctx.beginPath();
    ctx.moveTo(top.x, top.y - hh * 1.1);
    ctx.lineTo(right.x, right.y);
    ctx.lineTo(left.x, left.y);
    ctx.closePath();
    ctx.fill();
  }
}

function shade(hex: string, factor: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 0xff) * factor);
  const g = Math.round(((n >> 8) & 0xff) * factor);
  const b = Math.round((n & 0xff) * factor);
  return `rgb(${r}, ${g}, ${b})`;
}

/** A stylized placeholder creature sprite -- a drop shadow, a body
 * (ellipse), and a head (circle), in the real entity's species/role
 * color. These are deliberately simple geometric shapes, not art: the
 * ground-contact anchor and the single body/head split are the same
 * convention real segmented sprite art would need, so swapping in real
 * art later means replacing these draw calls, not re-deriving the
 * layout. The small vertical bob when `moving` is true is keyed to the
 * entity's own numeric id (so different individuals don't bob in
 * lockstep) and to the real world tick, purely a display animation --
 * it has no effect on anything the simulation computes. */
function drawCreature(
  lx: number,
  ly: number,
  elevationFrac: number,
  proj: IsoProjection,
  bodyColor: string,
  headColor: string,
  idForPhase: number,
  moving: boolean,
  isSelected: boolean,
  sizeMul: number,
): void {
  const { x: cx, y: groundY } = projectIso(lx, ly, elevationFrac, proj);
  const scale = Math.min(proj.tileW, proj.tileH * 2) * 0.22 * sizeMul;
  const tick = gen.world.substrate.tick;
  const bob = moving ? (Math.floor((tick + idForPhase * 3) / 3) % 2 === 0 ? -1 : 1) * scale * 0.08 : 0;

  // Drop shadow at true ground level.
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.beginPath();
  ctx.ellipse(cx, groundY, scale * 0.9, scale * 0.35, 0, 0, Math.PI * 2);
  ctx.fill();

  const bodyTopY = groundY - scale * 1.3 + bob;
  const bodyBottomY = groundY - scale * 0.1 + bob;

  if (isSelected) {
    ctx.strokeStyle = "#ffd95c";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, groundY, scale * 1.15, scale * 0.45, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.ellipse(cx, (bodyTopY + bodyBottomY) / 2, scale * 0.55, (bodyBottomY - bodyTopY) / 2, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = headColor;
  ctx.beginPath();
  ctx.arc(cx, bodyTopY - scale * 0.15, scale * 0.42, 0, Math.PI * 2);
  ctx.fill();
}

/** Real recorded interactions: food-sharing and successful hunts (from
 * the tail of each alive human's own knot -- these events are recorded
 * into every participant's/observer's knot identically, so entries are
 * deduped by a (tick, kind, participants) signature), plus real built
 * structures (`gen.recentPlacements`, already deduped and capped at 36
 * by `genesis.ts` itself). Nothing here is invented: each line names the
 * real event kind and the real numeric ids/amounts from its `detail`. */
function renderFeed(): void {
  const tick = gen.world.substrate.tick;
  const seen = new Set<string>();
  const lines: { at: number; text: string }[] = [];

  for (const h of gen.world.npcs) {
    const tail = h.knot.events.slice(-6);
    for (const ev of tail as readonly KnotEvent[]) {
      if (ev.kind !== "windfall-shared" && ev.kind !== "hunt-success") continue;
      if (tick - ev.at > 60) continue;
      const sig = `${ev.at}|${ev.kind}|${ev.participants.join(",")}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      if (ev.kind === "windfall-shared") {
        const d = ev.detail as { donorId: string; recipientId: string; protShared: number; lipidShared: number };
        const donor = findNpc(d.donorId)?.numericId;
        const recipient = findNpc(d.recipientId)?.numericId;
        lines.push({
          at: ev.at,
          text: `Human #${donor ?? "?"} shared food with Human #${recipient ?? "?"} (+${(d.protShared + d.lipidShared).toFixed(2)})`,
        });
      } else {
        const d = ev.detail as { hunterId: string; sizeClass: string; prot: number; lipid: number };
        const hunter = findNpc(d.hunterId)?.numericId;
        lines.push({
          at: ev.at,
          text: `Human #${hunter ?? "?"} made a successful ${d.sizeClass} hunt (+${(d.prot + d.lipid).toFixed(2)} food)`,
        });
      }
    }
  }
  for (const r of gen.recentPlacements.slice(-10)) {
    const builder = findNpc(r.builderId)?.numericId;
    // Placement receipts don't carry their own tick; approximate recency
    // with the current tick so they sort alongside knot-derived events
    // (they're already real and already capped/deduped by genesis.ts).
    lines.push({ at: tick, text: `Human #${builder ?? "?"} placed a ${r.kind} (${r.material})` });
  }

  lines.sort((a, b) => b.at - a.at);
  feed.innerHTML =
    lines
      .slice(0, 8)
      .map((l) => `<li>${l.text}</li>`)
      .join("") || `<li class="hint">No real interactions recorded yet.</li>`;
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
  followCheckbox.checked = false;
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
followCheckbox.addEventListener("change", render);
radiusInput.addEventListener("input", render);

// Fast-forwards with NO rendering and no animation delay -- not "playing
// fast," a genuinely different operation -- until founding actually
// happens (gen.epoch becomes E4_HUMANITY), then zooms on the real
// founding band and leaves the simulation paused so someone can press
// Play (at whatever speed) and watch from the moment humans actually
// exist, rather than sitting through E0-E3B first. The 20,000-step cap
// is a safety bound, not an expected value -- the epoch gate itself
// already guarantees E4_HUMANITY is reached in well under that (see
// genesis.test.ts's own "cannot stall forever" test), so hitting the
// cap would mean something is genuinely wrong, not just slow.
element<HTMLButtonElement>("#skip-founding").addEventListener("click", () => {
  running = false;
  playButton.textContent = "Play";
  let guard = 0;
  while (gen.epoch !== "E4_HUMANITY" && guard < 20000) {
    stepGenesis(gen, 1, true);
    guard += 1;
  }
  if (gen.epoch !== "E4_HUMANITY") {
    error.textContent = "Founding did not occur within the safety step limit -- try a different seed.";
  } else {
    error.textContent = "";
  }
  followCheckbox.checked = true;
  selected = null;
  render();
});

canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  const vp = getViewport();
  const proj = computeIsoProjection(vp.w, vp.h, bounds.width, bounds.height);
  const local = unprojectIso(event.clientX - bounds.left, event.clientY - bounds.top, proj);
  const clickX = vp.x0 + Math.max(0, Math.min(vp.w - 1, Math.round(local.x)));
  const clickY = vp.y0 + Math.max(0, Math.min(vp.h - 1, Math.round(local.y)));

  // Nearest living entity (by real cell distance), NPCs preferred on a
  // tie since they're drawn on top and are usually what someone meant to
  // click when markers overlap. The iso inverse above ignores elevation
  // (stated in isometric.ts), so this nearest-within-tolerance search is
  // what actually absorbs that small ambiguity, same as before.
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
  const interval = Number(speedSelect.value);
  if (now - lastStep >= interval) {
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
