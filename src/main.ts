import { createWorld } from "@sim/index";

// Dev smoke test only — proves the pipeline wires together end to end.
// Real rendering/UI is not designed yet.
const { world } = createWorld(12345, "dev-smoke-test");

const app = document.querySelector<HTMLDivElement>("#app");
if (app) {
  app.textContent = `EXEGESIS skeleton running. World seed: ${world.rootSeed} (${world.label ?? "unlabeled"})`;
}
