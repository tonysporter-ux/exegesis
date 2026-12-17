# EXEGESIS

An offline, non-AI, fully deterministic narrative RPG and world
generator. Every world is produced from a single root seed, through a
pipeline of layers that each individuate out of the one before:

```
IAS (origin field)
  → biology (LUCA → LECA → sapience)
    → CAF domains (phoneme, sign, architecture, clothing, tool, pathway)
      → language (native tongue emergence)
        → world / NPC (knot, braid, lens, testimony)
```

Nothing is hand-authored or assigned from a fixed list. Everything is
posited, plotted against the IAS and the world's emergent teleology,
then revised — and a world is only ready to play once its civilization
has reached a scored social-complexity threshold on its own.

## Status

This is a from-scratch rewrite, replacing an earlier Lovable-generated
prototype. The pipeline skeleton is wired together end to end, and
`src/ias/` has real generation logic: two coupled Gray-Scott reaction-
diffusion simulations (not static noise) that self-organize into
discrete "globs" through actual timestepped dynamics. Every other
module (`biology`, `caf`, `language`, `knot`, `npc`, `world`) is still
a typed stub — each documents its own design intent and open questions
at the top of its `index.ts`. See `docs/ARCHITECTURE.md` for the
higher-level design decisions (population scope, two-tier simulation,
emergent combat).

The browser entry point now opens a separate **physical lab**: two
initially separated seeded 3D particle clouds move toward each other,
shown in a 2D projection. Pause/play, single-step, reset with an integer
seed, zoom, and click a particle to inspect its mass, position, and
velocity. The system panel displays mass, momentum, energies, and
relative energy drift from the initial state.

This is a dimensionless prototype, not an astrophysically accurate
simulation. It uses fixed-step velocity Verlet, symmetric softened
Newtonian gravity, and a conservative short-range repulsion. The total
energy includes the repulsive contact potential; drift is
`(energy - initial energy) / |initial energy|` (absolute difference if
the initial energy is zero). Randomness is used only for the initial
clouds, never during stepping. It is not real SPH, chemistry, stars,
planets, or adaptive micro/macro physics. It is independent of the IAS
reaction-diffusion implementation; `createWorld` remains unchanged.

## Project structure

| Path             | Responsibility                                          |
| ---------------- | -------------------------------------------------------- |
| `src/core/`      | Deterministic RNG, shared vocabulary/types                |
| `src/ias/`       | Origin-field ("big bang") generation                       |
| `src/physics/`   | Independent dimensionless particle experiment             |
| `src/biology/`   | LUCA → LECA → sapience evolutionary ladder                 |
| `src/caf/`       | Cultural Atomic Framework domains                          |
| `src/language/`  | Native-tongue phoneme/lexicon emergence                    |
| `src/knot/`      | Knot (objective log) / braid (concepts) / lens (narration) |
| `src/npc/`       | NPC disposition, daily behavior, testimony                 |
| `src/world/`     | World state, terrain, factions, readiness gate             |
| `src/sim/`       | Orchestrates the layers in sequence                        |

## Commands

```bash
npm install       # first time only
npm run dev       # dev server (Vite)
npm test          # run the test suite (Vitest)
npm run typecheck # strict TypeScript check, no emit
npm run build     # typecheck + production build
```

## Determinism rule

No module may call `Math.random()` or any other non-seeded source.
All randomness flows through `createRng()` in `src/core/rng.ts`, with
child streams derived per subsystem (`rng.child("language")`, etc.) so
re-running one layer in isolation reproduces identical output.
