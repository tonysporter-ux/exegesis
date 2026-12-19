import {
  readPlanetHandoff,
  createDeepDiveSimulation,
  stepDeepDiveSimulation,
  currentChannels,
  nextRungWouldQualify,
  type DeepDiveSimulation,
  type DeepDiveOptions,
} from "./index";
import { PERSISTENCE_CHECK_STEPS } from "@ias/index";
import type { FieldChannelName } from "@core/types";
import type { BiologicalRung } from "@biology/index";
import { createSphereRenderer } from "./sphere-render";
import { buildTreeOfLife } from "@biology/tree-of-life";
import { renderTreeOfLifeSvg } from "./tree-of-life-render";

/** Human-facing names for each real rung in @biology/index's ladder --
 * display only, no new criteria invented here. */
const RUNG_LABELS: Record<BiologicalRung, string> = {
  substrate: "Substrate (no life)",
  luca: "LUCA (first common ancestor)",
  leca: "LECA (complex cells)",
  multicellular: "Multicellular life",
  "sexual-reproduction": "Sexual reproduction",
  sapience: "Sapience",
};

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");

const params = new URLSearchParams(window.location.search);
const id = params.get("id");
const payload = id ? readPlanetHandoff(id) : null;

if (!payload) {
  app.innerHTML = `
    <main>
      <header><h1>Planet Deep-Dive</h1></header>
      <p>No planet data found for this tab. Open this from a paused planet in the
      Gravitational Well lab's Accretion mode (or the Planet Chemistry lab) by
      clicking it while the simulation is paused -- that writes the planet's real
      chemistry here before opening this tab. A direct link, a stale tab, or a
      cleared browser storage will land here with nothing to show.</p>
      <p><a href="?experiment=gravity">Back to the Gravitational Well</a></p>
    </main>`;
} else {
  runDeepDive(payload);
}

function runDeepDive(payloadData: NonNullable<typeof payload>): void {
  app!.innerHTML = `
    <main>
      <header>
        <h1>Planet Deep-Dive${payloadData.sourceLabel ? `: ${payloadData.sourceLabel}` : ""}</h1>
        <p>One planet's real chemistry, simulated continuously and exclusively -- the same
        Gray-Scott stepping rule every other field in this project runs on, just with all
        computation dedicated to this one field, indefinitely.</p>
      </header>
      <div class="layout">
        <section class="view" aria-label="3D rendering of the planet's real chemistry">
          <div id="sphere-container" class="sphere-container"></div>
          <p class="hint">A real sphere, lit and rotating -- surface color and bump come directly from the
          live density/energy/cohesion/volatility channels (see sphere-texture.ts's own doc comment for the
          exact formula), not a separate illustration. This is a visual read of the same four grids below,
          nothing more.</p>
          <details>
            <summary>Raw channel grids (${payloadData.resolution}×${payloadData.resolution})</summary>
            <div class="channel-grid">
              <div class="channel-cell"><canvas id="c-density" width="${payloadData.resolution}" height="${payloadData.resolution}"></canvas><span>Density</span></div>
              <div class="channel-cell"><canvas id="c-energy" width="${payloadData.resolution}" height="${payloadData.resolution}"></canvas><span>Energy</span></div>
              <div class="channel-cell"><canvas id="c-cohesion" width="${payloadData.resolution}" height="${payloadData.resolution}"></canvas><span>Cohesion</span></div>
              <div class="channel-cell"><canvas id="c-volatility" width="${payloadData.resolution}" height="${payloadData.resolution}"></canvas><span>Volatility</span></div>
              ${payloadData.atmosphere ? `<div class="channel-cell"><canvas id="c-atmosphere" width="${payloadData.atmosphere.resolution}" height="${payloadData.atmosphere.resolution}"></canvas><span>Atmosphere (clouds)</span></div>` : ""}
            </div>
            <p class="hint">Each pixel is one real simulated grid cell; rendered crisp/blocky on purpose, not smoothed.${payloadData.atmosphere ? ` Atmosphere is a separate ${payloadData.atmosphere.resolution}×${payloadData.atmosphere.resolution} field -- a different grid than the four above, not a fifth channel of the same one.` : ""}</p>
          </details>
        </section>
        <aside>
          <section>
            <h2>Controls</h2>
            <div class="buttons"><button id="play" type="button">Pause</button><button id="step" type="button">Single step</button></div>
            <label for="speed">Ticks per frame <span id="speed-value"></span></label>
            <input id="speed" type="range" min="1" max="20" step="1" value="1">
            <label for="mutual">Coupling</label>
            <select id="mutual">
              <option value="one-way">One-way (A -> B only, as merged)</option>
              <option value="mutual">Mutual (A <-> B, real feedback loop)</option>
            </select>
            <label for="kind">Interference form (when mutual)</label>
            <select id="kind">
              <option value="feed">feed</option>
              <option value="kill">kill</option>
              <option value="diffusion">diffusion</option>
              <option value="pulsedFeed">pulsedFeed</option>
            </select>
            <p class="hint">Changing these mid-run genuinely changes this field's future, in real time -- it's the same stepAWithInterference rule every world is generated with, just handed different settings.</p>
          </section>
          <section><h2>System</h2><dl id="diagnostics"></dl></section>
          <section><h2>Systems detected (real, persistence-checked)</h2><div id="systems">Collecting first persistence window (${PERSISTENCE_CHECK_STEPS} ticks)...</div></section>
          <p class="disclaimer">"Systems" are individuateChannels's own real glob detection, run on a snapshot from ${PERSISTENCE_CHECK_STEPS} ticks ago compared against the field as it stands now -- the same persistence standard every glob in this project is held to, not a lighter one invented for this page.</p>
          <section><h2>Habitability</h2><p>${payloadData.habitability.hasLiquidWaterSurface ? "&#x2713; " : "&#x2717; "}${payloadData.habitability.note}</p></section>
          <section><h2>Biology</h2><dl id="biology"></dl></section>
          <p class="disclaimer">The real connection between this planet's own physics and its biology: the ladder below can only ever leave "substrate" if this world's real surface is, right now, genuinely liquid water (see Habitability above) -- not just whether this field's own chemistry structure happens to qualify. A lava world or a frozen world can have a perfectly qualifying field and still never produce LUCA.</p>
          <section><h2>Population (real energy &amp; age)</h2><div id="population">Not yet tracked -- begins once this world's biology reaches LECA.</div></section>
          <p class="disclaimer">Each tracked organism draws real energy from its own sustaining channels (density+energy or cohesion+volatility, depending on its own core system) at its own location, genuinely depleting them there -- and pays a real per-tick upkeep cost regardless. A strictly larger organism in real encounter range of a smaller one can also drain the smaller one's reserve directly (predation) -- a real, conservative transfer, not sourced from the field. One with zero reserve left has died, recorded as "starvation" or "predation" depending on which actually crossed it to zero; it stays listed (not erased) so population turnover is visible. Age also drains a small, separate amount directly out of the organism's own sustaining channels every tick, independent of whether it's finding food -- real cellular wear, not food scarcity. Once biology reaches sexual reproduction, two distinct well-fed organisms in encounter range can found real offspring (real inherited traits, a real field seed, a real paid cost) -- shown above as a generation number and parent ids once a new organism is actually detected realizing one.</p>
          <section><h2>Tree of life</h2><div id="tree-of-life" class="tree-of-life"></div></section>
          <p class="disclaimer">Every organism this world has ever tracked, alive or long dead (nothing here is ever erased), laid out left-to-right by real generation and connected by its two real recorded parents -- column position is generation, row position is a deterministic layout choice (nearest free slot to the midpoint of a node's own parents), not a measured quantity. Circle fill is alive (green) vs dead (gray, cause and tick in the tooltip); ring color is real persisted genetic allele (@biology/lineage); fade is real light-metabolism value. A gold-family ring marks the exact organisms a confirmed divergence event named below -- it is drawn ONLY on those specific organisms, never propagated onto their descendants, since this project has never measured what system any of those descendants actually carry.</p>
        </aside>
      </div>
    </main>`;

  const sim: DeepDiveSimulation = createDeepDiveSimulation(payloadData);
  let running = true;
  let options: DeepDiveOptions = { mutualCoupling: false, interferenceKind: "feed" };

  function element<T extends Element>(selector: string): T {
    const found = document.querySelector<T>(selector);
    if (!found) throw new Error(`Missing element: ${selector}`);
    return found;
  }
  const play = element<HTMLButtonElement>("#play");
  const speed = element<HTMLInputElement>("#speed");
  const mutual = element<HTMLSelectElement>("#mutual");
  const kind = element<HTMLSelectElement>("#kind");
  const output = element<HTMLDListElement>("#diagnostics");
  const systemsEl = element<HTMLDivElement>("#systems");
  const biologyEl = element<HTMLDListElement>("#biology");
  const populationEl = element<HTMLDivElement>("#population");
  const treeOfLifeEl = element<HTMLDivElement>("#tree-of-life");

  const canvases: Record<FieldChannelName, HTMLCanvasElement> = {
    density: element("#c-density"),
    energy: element("#c-energy"),
    cohesion: element("#c-cohesion"),
    volatility: element("#c-volatility"),
  };
  const contexts: Record<FieldChannelName, CanvasRenderingContext2D> = {
    density: canvases.density.getContext("2d")!,
    energy: canvases.energy.getContext("2d")!,
    cohesion: canvases.cohesion.getContext("2d")!,
    volatility: canvases.volatility.getContext("2d")!,
  };

  function renderGrid(ctx: CanvasRenderingContext2D, resolution: number, data: Float64Array): void {
    const image = ctx.createImageData(resolution, resolution);
    for (let i = 0; i < data.length; i++) {
      const value = Math.max(0, Math.min(1, data[i] ?? 0));
      const gray = Math.round(value * 255);
      image.data[i * 4] = gray;
      image.data[i * 4 + 1] = gray;
      image.data[i * 4 + 2] = gray;
      image.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }

  function renderChannel(channel: FieldChannelName, data: Float64Array): void {
    renderGrid(contexts[channel], sim.resolution, data);
  }

  const atmosphereCanvas = payloadData.atmosphere ? document.querySelector<HTMLCanvasElement>("#c-atmosphere") : null;
  const atmosphereCtx = atmosphereCanvas?.getContext("2d") ?? null;

  const sphereRenderer = createSphereRenderer(element<HTMLDivElement>("#sphere-container"));

  function format(value: number): string { return value.toPrecision(5); }

  function draw(): void {
    const channels = currentChannels(sim);
    renderChannel("density", channels.density);
    renderChannel("energy", channels.energy);
    renderChannel("cohesion", channels.cohesion);
    renderChannel("volatility", channels.volatility);
    if (sim.atmosphere && atmosphereCtx) renderGrid(atmosphereCtx, sim.atmosphere.resolution, sim.atmosphere.field.v);
    sphereRenderer.update(channels, sim.resolution, sim.atmosphere?.field);

    output.innerHTML = `
      <dt>Tick</dt><dd>${sim.tick}</dd>
      <dt>Mass (inherited from source planet)</dt><dd>${format(payloadData.mass)}</dd>
      <dt>Resolution</dt><dd>${sim.resolution}×${sim.resolution}</dd>
      <dt>Params A (feed/kill)</dt><dd>${format(sim.paramsA.feedRate)} / ${format(sim.paramsA.killRate)}</dd>
      <dt>Params B (feed/kill)</dt><dd>${format(sim.paramsB.feedRate)} / ${format(sim.paramsB.killRate)}</dd>${
        sim.atmosphere
          ? `<dt>Atmosphere</dt><dd>${sim.atmosphere.resolution}×${sim.atmosphere.resolution}, tick ${sim.atmosphere.tick}, feed/kill ${format(sim.atmosphere.params.feedRate)} / ${format(sim.atmosphere.params.killRate)}</dd>`
          : ""
      }`;

    if (sim.lastSystems) {
      const { atTick, globs } = sim.lastSystems;
      systemsEl.innerHTML = globs.length === 0
        ? `As of tick ${atTick} (confirmed through tick ${sim.tick}): no persistent systems individuated.`
        : `<p>As of tick ${atTick} (confirmed through tick ${sim.tick}): ${globs.length} persistent system(s).</p>
           <ol>${globs
             .map((g) => `<li>#${g.id}: dominant ${g.dominantChannel}, size ${g.size} cells, centroid (${format(g.centroidX)}, ${format(g.centroidY)}), stability ${format(g.stability)}</li>`)
             .join("")}</ol>`;
    }

    const stuckAtSubstrateButReady = sim.biology.rung === "substrate" && !payloadData.habitability.hasLiquidWaterSurface && nextRungWouldQualify(sim);
    biologyEl.innerHTML = `
      <dt>Current rung</dt><dd>${RUNG_LABELS[sim.biology.rung]}</dd>${
        stuckAtSubstrateButReady
          ? `<dt>Why it hasn't advanced</dt><dd>This field's own real chemistry structure already qualifies for LUCA -- it's the real physical habitability gate above, not the chemistry, holding it at substrate.</dd>`
          : sim.biology.rung === "substrate"
          ? `<dt>Why it hasn't advanced</dt><dd>${payloadData.habitability.hasLiquidWaterSurface ? "No qualifying field structure yet." : "Blocked by habitability (see above); this field's own structure doesn't qualify yet either."}</dd>`
          : ""
      }`;

    if (sim.population.organisms.length > 0) {
      const alive = sim.population.organisms.filter((o) => o.alive);
      const dead = sim.population.organisms.filter((o) => !o.alive);
      const bornFromReproduction = sim.population.organisms.filter((o) => o.parentIds !== undefined).length;
      const confirmedSpeciation = sim.speciation.confirmed;
      populationEl.innerHTML = `
        <p>${alive.length} alive, ${dead.length} dead (of ${sim.population.organisms.length} ever tracked)${
          bornFromReproduction > 0 ? `, ${bornFromReproduction} with real recorded ancestry` : ""
        }.</p>
        <ol>${sim.population.organisms
          .map((o) => {
            const pct = Math.round((o.energy / Math.max(o.energyCapacity, 1e-9)) * 100);
            const lineage = o.parentIds ? `, gen ${o.generation}, parents #${o.parentIds[0]}+#${o.parentIds[1]}` : "";
            const genetics =
              o.compatibilityAllele !== undefined
                ? `, allele ${o.compatibilityAllele}${o.lightMetabolism !== undefined ? ` / light ${o.lightMetabolism.toFixed(2)}` : ""}`
                : "";
            return `<li>#${o.id}: ${o.alive ? `alive, energy ${pct}% of capacity, age ${o.age} ticks${lineage}${genetics}` : `dead (${o.causeOfDeath}, tick ${o.diedAtTick})${lineage}${genetics}`}</li>`;
          })
          .join("")}</ol>${
        confirmedSpeciation.length > 0
          ? `<p>${confirmedSpeciation.length} confirmed real divergence event${confirmedSpeciation.length === 1 ? "" : "s"} (sustained system split within one traced family): ${confirmedSpeciation
              .map((e) => {
                const context =
                  e.compatibilityAlleleA !== undefined && e.compatibilityAlleleB !== undefined
                    ? ` (alleles ${e.compatibilityAlleleA} vs ${e.compatibilityAlleleB})`
                    : "";
                return `#${e.organismAId} (${e.systemA}) vs #${e.organismBId} (${e.systemB}), common ancestor #${e.mrcaId}${context}`;
              })
              .join("; ")}.</p>`
          : sim.population.organisms.some((o) => o.parentIds !== undefined)
          ? `<p>No confirmed real divergence yet -- this is a coarse, single-trait (core system A/B) signal and requires a sustained split within one real traced family, not just any two distinct organisms.</p>`
          : ""
      }`;
    } else if (sim.biology.rung !== "substrate" && sim.biology.rung !== "luca") {
      populationEl.innerHTML = `<p>No organisms detected yet this window.</p>`;
    }

    treeOfLifeEl.innerHTML = renderTreeOfLifeSvg(buildTreeOfLife(sim.population, sim.speciation));
  }

  function setRunning(value: boolean): void {
    running = value;
    play.textContent = running ? "Pause" : "Play";
  }

  function readOptions(): void {
    options = {
      mutualCoupling: mutual.value === "mutual",
      interferenceKind: kind.value as DeepDiveOptions["interferenceKind"],
    };
  }

  play.addEventListener("click", () => setRunning(!running));
  element<HTMLButtonElement>("#step").addEventListener("click", () => {
    setRunning(false);
    stepDeepDiveSimulation(sim, options);
    draw();
  });
  mutual.addEventListener("change", readOptions);
  kind.addEventListener("change", readOptions);
  speed.addEventListener("input", () => {
    element<HTMLSpanElement>("#speed-value").textContent = `${speed.value}×`;
  });
  element<HTMLSpanElement>("#speed-value").textContent = `${speed.value}×`;

  function frame(): void {
    if (running) {
      const ticksPerFrame = Number(speed.value);
      for (let i = 0; i < ticksPerFrame; i++) stepDeepDiveSimulation(sim, options);
      draw();
    }
    // Rotation continues even while the simulation itself is paused --
    // it's a camera/viewing convenience, not simulated state, so pausing
    // the chemistry should not also freeze the view of it.
    sphereRenderer.renderFrame();
    requestAnimationFrame(frame);
  }
  draw();
  requestAnimationFrame(frame);
}
