import { presetInput, runCollision, type Preset } from "./index";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("Missing app container");

app.innerHTML = `
  <main>
    <header>
      <h1>C–N collision experiment</h1>
      <p>Two 1 kg specimens · illustrative energy bookkeeping, not a planetary impact simulation</p>
    </header>
    <div class="layout">
      <section>
        <h2>Checkpoint and audit log</h2>
        <p>Advance through initialization, contact, and assessment. No bodies are merged.</p>
        <pre id="audit" class="collision-audit" aria-live="polite"></pre>
      </section>
      <aside>
        <section>
          <h2>Controls</h2>
          <label for="preset">Preset</label>
          <select id="preset">
            <option value="ambient">Room temperature, no impact</option>
            <option value="energetic">Room temperature, energetic impact</option>
            <option value="cryogenic">Liquid nitrogen phase-change illustration</option>
          </select>
          <label for="velocity">Relative impact speed (m/s; 0–10000)</label>
          <input id="velocity" type="number" min="0" max="10000" step="1">
          <label for="angle">Angle from normal (degrees; 0–90)</label>
          <input id="angle" type="number" min="0" max="90" step="1">
          <label for="area">Prescribed contact area (m²; &gt;0–0.1)</label>
          <input id="area" type="number" min="0.000001" max="0.1" step="0.001">
          <p id="error" class="error" role="status"></p>
          <div class="buttons">
            <button id="reset" type="button">Apply / reset</button>
            <button id="next" type="button">Next checkpoint</button>
          </div>
          <div class="buttons">
            <button id="run" type="button">Complete</button>
            <button id="export" type="button">Export snapshot</button>
          </div>
        </section>
        <p class="disclaimer">No validated C(s) + N₂ kinetics are available in this experiment. High-energy shock, individual final velocities and physical ejecta are not solved. See README for assumptions and sources.</p>
      </aside>
    </div>
  </main>
`;

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element: ${selector}`);
  return found;
}

const preset = element<HTMLSelectElement>("#preset");
const velocity = element<HTMLInputElement>("#velocity");
const angle = element<HTMLInputElement>("#angle");
const area = element<HTMLInputElement>("#area");
const audit = element<HTMLPreElement>("#audit");
const error = element<HTMLParagraphElement>("#error");
const next = element<HTMLButtonElement>("#next");
let result = runCollision(presetInput("ambient"));
let checkpoint = 0;

function snapshot() {
  return {
    experiment: "C–N collision",
    checkpoint: ["initial", "contact", "assessment"][checkpoint],
    input: result.input,
    assumptions: result.assumptions,
    initial: result.initial,
    ...(checkpoint >= 1 ? { contact: result.contact } : {}),
    ...(checkpoint >= 2 ? { final: result.final, chemistry: result.chemistry, ledger: result.ledger } : {}),
  };
}

function render() {
  audit.textContent = JSON.stringify(snapshot(), null, 2);
  next.disabled = checkpoint === 2;
}

function loadPreset() {
  const values = presetInput(preset.value as Preset);
  velocity.value = String(values.velocity);
  angle.value = String(values.angle);
  area.value = String(values.contactArea);
  apply();
}

function apply() {
  try {
    if ([velocity, angle, area].some((field) => field.value.trim() === "")) throw new RangeError();
    result = runCollision({
      preset: preset.value as Preset,
      velocity: Number(velocity.value),
      angle: Number(angle.value),
      contactArea: Number(area.value),
    });
    checkpoint = 0;
    error.textContent = "";
    render();
  } catch {
    error.textContent = "Enter finite values within the displayed bounds; the previous checkpoint is unchanged.";
  }
}

preset.addEventListener("change", loadPreset);
element<HTMLButtonElement>("#reset").addEventListener("click", apply);
next.addEventListener("click", () => { checkpoint = Math.min(2, checkpoint + 1); render(); });
element<HTMLButtonElement>("#run").addEventListener("click", () => { checkpoint = 2; render(); });
element<HTMLButtonElement>("#export").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot(), null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "collision-specimen.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
});
loadPreset();
