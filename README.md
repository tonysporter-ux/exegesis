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

## Gravitational Well

Select **Gravitational Well** in the browser to run a separate, planar
Newtonian disk experiment. A seed initializes 80 irregularly distributed
particles in an annulus around a moving massive star. Initial velocities
are tangential circular-orbit estimates for the softened star potential;
disk self-gravity and contacts subsequently perturb those orbits. Changing
between A (gravity only) and B (gravity plus elastic contact) restarts
the same applied seed. Enter a new seed and press Restart to apply it.
Pause, single-step, zoom, speed, and body inspection are available. The
simulation pauses if values become non-finite or energy drift exceeds 5%.

The model uses dimensionless units with G = 1, star mass 10, total disk
mass 0.1, and fixed timestep 0.01. Every pair exerts equal and opposite
forces, including the star; the system starts in its center-of-mass rest
frame. Gravity uses Plummer softening ε = 0.08:
`U = -G m₁ m₂ / sqrt(r² + ε²)`. In B, overlapping circular bodies also
experience a conservative linear spring contact force with stiffness
`100 m₁ m₂ / (m₁ + m₂)` and corresponding potential energy. These are
finite-size elastic contacts, not merging, fragmentation or friction.
Velocity Verlet uses no per-step randomness. Energy drift is relative to
the initial total including contact energy; angular momentum is measured
about the fixed coordinate origin. Bound counts use instantaneous
star-relative two-body specific energy, ignoring other disk particles;
orbiting is the bound subset whose tangential speed exceeds 10% of its
total relative speed. Escaping means unbound and moving outward. These
are diagnostics, not permanent classifications, and unbound inward
particles belong to neither category.

The long-run circular-orbit and conservation tests check this fixed-step
approximation, not astrophysical fidelity. Close encounters, high density,
and large contact overlaps can require a smaller timestep; the displayed
drift warning is not a proof of accuracy. There is no gas, radiation,
accretion sink, or relativistic spacetime metric. Mode C is disabled until
a validated conservative gas solver and explicit dust–gas drag can track
equal-and-opposite momentum exchange and kinetic-to-thermal energy transfer.
A realistic accretion study would additionally require convergence tests,
appropriate physical scales, thermodynamics, and resolved collision and
boundary treatments.

## Project structure

| Path             | Responsibility                                          |
| ---------------- | -------------------------------------------------------- |
| `src/core/`      | Deterministic RNG, shared vocabulary/types                |
| `src/ias/`       | Origin-field ("big bang") generation                       |
| `src/physics/`   | Independent dimensionless particle experiment             |
| `src/gravity/`   | Independent Newtonian disk experiment                    |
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
