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

## Protocell / Emergent Organization Lab

Select **Protocell Lab** for an independent, simplified mesoscopic
experimental chemistry model. It does not change Planet Deep-Dive, its
abstract Gray–Scott channels, or its programmed biology ladder. Neither
this lab's enclosures nor a threshold crossing are life, reproduction,
or a prediction of a path to LUCA.

The 32×32 grid holds nonnegative, dimensionless inventories of generic
food, amphiphile-like material, waste, and a separate energy currency.
One unit of food plus one unit of energy can produce one unit of
amphiphile; amphiphile slowly converts to waste. Energy used in the
reaction is counted as consumed, not as matter. Food and energy enter,
and waste and energy leave, through the outer edges. The accounting panel
shows initial inventories, cumulative fluxes, consumption and balance
errors. These are generic conserved material units, not identified
molecules or a verified elemental/thermodynamic reaction.

The amphiphile occupancy follows a conservative, bounded, discrete
phase-field update: a double-well local potential favors two phases and
a gradient penalty favors smooth interfaces. Seeded initial fluctuations,
not prepainted membranes, initiate organization; stepping uses no random
draws. Food, waste and energy diffuse across neighboring cells with
permeability reduced by high amphiphile occupancy, but never to zero.
This is a phenomenological phase-separating material, **not** a lipid
bilayer, calibrated chemistry, hydrodynamics or a membrane with resolved
surface tension. Interiors share the same grid and react locally; they
exchange material across the leaky boundary.

For inspection only, a flood fill calls a low-amphiphile region enclosed
when it cannot reach the grid edge through cells below occupancy 0.62.
Cell overlap tracks identities between steps; on a topological split the
largest matching region retains its ID and another gets a parent ID.
The separation event records the food, amphiphile, waste and energy in
the child's cells that overlapped the parent at that step; this is a
spatial continuity measurement, not genetic inheritance.
Merges, openings and threshold flicker can make this approximation
ambiguous. No material is copied or offspring spawned. The phase-field
can pinch a narrow neck in a deliberately initialized test geometry;
spontaneous growth and division are not guaranteed and observed pockets
can be transient. Engulfment, endosymbiosis, genetic inheritance and
atomistic reactions are not implemented. Seven sampled seeds (1–5, 42,
12345) produced transient pockets within 2,500 steps, not a statistical
claim about their likelihood or stability.

Use Pause/Play, Single step, seed and Restart (restart pauses), and speed
(one to four steps per frame). Choose a species, boundary or permeability
view and click an enclosed interior to inspect its local inventories.
The history plot independently scales enclosure count, enclosed area,
total amphiphile and transport; the event log records topology changes.
Save locally uses browser storage; Export downloads a JSON snapshot and
Import or Load local restores it paused, including identity and history.
Runs stop at 10,000 steps. The fixed grid, four-step frame budget, bounded
history and snapshot size keep work bounded; there is no adaptive solver
or claim of numerical convergence.

## Matrix Chemistry 001

Open **Matrix Chemistry 001** or use `?experiment=matrix`. This is a
separate, invented artificial-life sandbox, **not literal chemistry**.
It does not assign organism types, organs, or a copying command. Complex
self-replication has not been demonstrated by this v1 experiment.

Enter an unsigned 32-bit seed and restart to apply it and the chosen
starting pool. The default has a bonded 3×3 seed and 160 scattered free
symbols; the alternative has 160 randomly scattered free symbols and no
seed. Pause/resume, single-step, speed, selecting a symbol, and explicitly
mutating that symbol to the next kind are available. Export saves the
complete simulation including RNG, history and lineage candidates; import
validates it and pauses. The same seed and sequence of actions give exactly
the same state. Grid edges are closed and sites hold at most one symbol.

There are four kinds (0–3). Their symmetric contact affinities are:

```
    0  1  2  3
0   2  1  3  1
1   1  3  1  2
2   3  1  2  1
3   1  2  1  3
```

Each tick transfers at most one unit from a finite 4,000-unit input
reservoir to the initial 100-unit bank. Up to 96 randomly sampled
components attempt a one-cell translation or quarter-turn; blocked moves
do nothing, and successful moves cost one bank unit converted to heat.
Up to 96 sampled neighbor contacts can form a bond with probability
affinity/4, releasing that affinity into the bank; a sampled existing
bond can break with probability 1/64 if the bank can pay its affinity.
Up to eight sampled bonds attempt to exchange their endpoint kinds: the
change in all bond affinities is charged or released, and a successful
exchange also costs one unit to heat. Thus arrangement and neighboring
bonds affect possible construction without a special replication rule.
Mutation changes one selected kind, with the same bond-energy adjustment.
The conserved energy is `bank + reservoir + heat - sum(bond affinities)`;
the initial seed's bonds are included in the initial energy. The material
invariant is the total symbol count (explicit mutation changes its kind).

Connected components are computed from bonds. Inspection reports assembly
and local (Manhattan radius two) metrics in this order: uptake (new bonds
joining previously separate components), catalytic activity (accepted
local exchanges), structural integrity (internal bonds per symbol), and
transport (successful moves). Activity counters are per symbol per elapsed
tick, not chemical rates; they are descriptive proxies, not assigned
functional regions. A parent-child **candidate** is recorded only when an
existing component splits into separate multi-symbol fragments. A candidate
is discarded if either tracked component disappears. After 20 consecutive
ticks within `max(0.1, 50% of baseline)` of each of the retained parent's
split-time metrics, with some subsequent activity and both components still
separate, the history notes similar activity. The child's rates use activity
observed since detachment, not inherited pre-split counters; newly joined
symbols' previous activity is excluded. This is not proof of offspring
propagation or reproduction. History and candidate records are capped at
100 each; the grid, inventory and per-tick work are bounded.

Falsifiable success criteria for a future run: from a recorded seed and
settings, a detached multi-symbol fragment must independently acquire
material and subsequently produce another detached, independently active
fragment, with a reproducible chain of observed bond/split events and zero
material or energy error. Compare repeated seeded and random-pool runs,
including an empty-resource control. A single split, similarity score, or
visual pattern alone is not success; this prototype does not claim it.

## Project structure

| Path             | Responsibility                                          |
| ---------------- | -------------------------------------------------------- |
| `src/core/`      | Deterministic RNG, shared vocabulary/types                |
| `src/ias/`       | Origin-field ("big bang") generation                       |
| `src/physics/`   | Independent dimensionless particle experiment             |
| `src/gravity/`   | Independent Newtonian disk experiment                    |
| `src/protocell/` | Independent phase-field chemistry experiment             |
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
