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

### Pause-at-contact operator workflow

The Planet Chemistry lab now defaults to **Pause at contact**. Its
existing **Legacy automatic merge** remains an explicit opt-in. The
pause path uses the orbital integrator's one-step start/end chord and a
swept-circle intersection to estimate the earliest contact fraction,
then advances all bodies to just before the contact point. This avoids
the usual end-of-tick penetration for a swept crossing, but it is a
bounded chord approximation, not a continuous N-body solver. If a
system is already overlapping when the pause path starts, the checkpoint
labels that prior contact as unresolved rather than pretending it found
the earlier event time.

At contact the global integrator stops and a version-1 immutable
checkpoint captures the tick fraction, deterministic event ID, all
bodies' mass, position, velocity, Gray-Scott channel arrays, reaction
parameters and preset provenance, plus contact normal, point and
relative velocity for the queued pairs. Checkpoint state is autosaved in
browser storage and can be exported; a bounded history of the latest 20
events is also retained and exportable. Reloading a matching seed and
planet-count restores a valid pending checkpoint and leaves the system
paused. Manual stepping and play cannot advance while it is pending.
Multiple pairs at the same earliest contact fraction are queued
deterministically together.

**Inspect event** opens a detached immutable snapshot; it does not run
invented molecular dynamics. This prototype's stored Gray-Scott fields
are not elemental inventories or chemical species. Three dimensions,
species/phase inventories, density, temperature/thermodynamics, shape,
attitude, spin, inertia, and impact environment are explicitly marked
not modeled in the event. There are no validated shock equations or
direct C(s) + N₂ kinetics here, so reaction products, rates, ejecta and
thermal outcomes are unresolved. Do not interpret the existing
dimensionless planet merge chemistry as a chemical impact model.

The only available handback is an explicit **Commit unchanged, mark
unresolved & resume**. It atomically verifies that the orbital state
still matches the checkpoint, restores the exact distinct bodies and
their chemistry fields, and records the event as committed once.
Mass and orbital momentum before and after this unchanged handback are
audited; energy is not modeled by the orbital chemistry experiment.
Committed pairs are suppressed until they separate so the same contact
cannot pause repeatedly. While the operator has explicitly marked the
impact unresolved, the orbital approximation can pass through that pair.
This is not a physically resolved stable impact state; a validated
impact/fragmentation model is required before claiming that status. The
legacy merge mode remains available for prior behavior but still is not
a supported reaction or collision-physics model.

## Geometric Chemistry

Open **Geometric Chemistry** or use `?experiment=geometric` (on GitHub
Pages: `https://tonysporter-ux.github.io/exegesis/?experiment=geometric`).
It sits alongside Matrix Chemistry 001 and leaves that lab unchanged. It
is an invented, deterministic sandbox, **not literal chemistry**, and it
contains no "reproduce" or "create life" rule. Code lives in
`src/geometric/`.

Circles occupy a bounded hexagonal lattice of radius 6 (six-around-one
packing). Each circle has 12 perimeter sites at 30° spacing and an internal
graph of chords between sites, stored as a 66-bit edge bitset (three 22-bit
words). Rotations are multiples of 30°; the six neighbor directions face
sites 1, 3, 5, 7, 9, 11, and the opposite neighbor faces the site six steps
around. Each circle carries energy, integrity (max 8), a material reserve,
and a derived color: hue from chord count and rotation, saturation (shade)
from integrity, lightness (tone) from energy. Starting arrangements are one
seven-circle cluster or 24 scattered circles; each gets a random motif
(star, triangle, square, hexagon or four asymmetric chords) at a random
rotation.

Every tick first moves `rate` units (default 2) from the input reservoir
into one random circle, then evaluates one universal local
rulebook against an immutable copy of the previous state, resolving
proposals in fixed id order:

- **stressBreak / fragment** — a bond whose facing site has no chord, or
  more bonds than chords, drains integrity; at half integrity one
  unsupported bond breaks, at zero the circle sheds all chords (material
  returns to its reserve) and all bonds.
- **adhere** — unbonded neighbors whose facing sites both carry chords bond
  with probability `(degA + degB) / 8`; otherwise the contact is counted
  as **no reaction**.
- **transfer** — bonded pairs with an energy gap of 2 or more pass 1 unit.
- **release** — a bonded pair whose facing support was lost (or rarely at
  random) breaks if one side can pay 1 energy to heat.
- **grow / prune / rearrange** — adding a chord costs 2 energy and 1
  material, removing one costs 1 energy and returns 1 material, moving a
  chord endpoint one site costs 1 energy. Geometry visibly changes.
- **rotate** — an unbonded circle next to neighbors it cannot face rotates
  by the smallest multiple of 30° that aligns a chord with a neighbor.
- **drift** — an unbonded circle moves to a free adjacent cell (1 energy).

The energy input is configurable on restart: **units per tick** (0–50)
and **reservoir capacity** (default 3,000; 0 = unlimited open system).
With the default finite budget the input runs out at tick 1,500 and the
system then quiesces as circle energy becomes heat; set capacity to 0 to
keep driving it indefinitely. Conserved energy is `Σ circle energy + heat
- energy supplied so far`, which balances in both finite and unlimited
modes; conserved material is `Σ (reserve + chord count)`. The panel shows both errors, total
no-reaction contacts, and per-rule activation counts. Select a circle to
see its position, rotation, ledger values, chord list, bonds (with facing
site) and recent rule-trigger history. "Toggle chord" applies a controlled
one-chord mutation to the selected circle at the normal cost. Export writes
the full state including the RNG; import validates and pauses. The same
seed, arrangement and sequence of actions replay exactly.

The **Run status** panel reports recent/overall/worst step time in
milliseconds, how long ago the last tick advanced, and the bounded event
history (200 entries). It distinguishes a halted simulation (a thrown
error stops the loop and is shown in red) from a hidden browser tab
(animation frames are suspended, so ticks pause) and from energy
exhaustion: with the default finite reservoir, input stops at tick 1,500,
remaining circle energy dissipates to heat and the picture stops changing
even though ticks continue. Rendering is capped at 30 frames per
second and each frame spends at most 12 ms stepping, so the controls stay
responsive regardless of the chosen speed. A test runs 20,000 ticks in
both arrangements and checks conservation, bounded memory and step time.

## Chemical Collision experiment

The separate **Chemical Collision** view is a small, deterministic
bookkeeping experiment, not an atomistic or planetary collision solver.
It does not alter the other labs or biology. Apply a preset or bounded
inputs, advance through the three checkpoints, and export the current
specimen snapshot as JSON. Each calculation is constant time with two
specimens; there is no animation loop or unbounded history.

Each specimen has mass 1 kg: graphite C(s) and N₂, initially at 101325 Pa.
The room-temperature cases start at 298.15 K; the additional cryogenic
illustration starts nitrogen as liquid at its normal boiling point
(77.36 K), while carbon remains at 298.15 K. The initial density
approximations are 2260 kg/m³ for graphite, 807 kg/m³ for saturated liquid
nitrogen and the ideal-gas density for N₂ gas. The respective constant
heat capacities used are 710 J/(kg K) for graphite and 1040 J/(kg K) for
N₂ gas. Liquid nitrogen's approximate heat capacity, 2040 J/(kg K), is
reported but not used because the liquid starts at its boiling point.
The nitrogen latent heat is approximated as 5.58 kJ/mol. These
rounded values are illustrative, not a high-precision equation of state.

The user prescribes a contact area and angle from the normal; neither
determines the deliberately uncalibrated energy partition. The relative
impact energy is `½ μ v²`, with reduced mass μ = 0.5 kg. Of this energy,
50% is assigned to heat, 30% to a deformation reservoir, and 20% to an
ejecta-energy reservoir. The heat is divided equally between specimens.
These fractions are assumptions, not measurements or predictions.
The reservoirs do not model deformation, ejecta mass or trajectories.
Momentum and center-of-mass kinetic energy are retained in the ledger;
the x axis is the contact normal, and carbon initially moves at the
selected angle while nitrogen is stationary. Individual post-impact
velocities are not solved. There is no automatic
merger. The pooled elemental inventory is accounting, not simulated
diffusion or thermal equilibration; the two specimens do not exchange heat.

The thermal calculation treats each heat allocation as a constant-pressure
enthalpy increment. Nitrogen at its boiling point can vaporize using the
latent heat before its gas warms; phase fractions are reported while
boiling. At 101325 Pa, the ledger separates approximate nitrogen expansion
work `P ΔV` from internal-energy increase, using ideal-gas volume and
constant liquid volume, and neglects graphite expansion. Once a predicted
temperature exceeds 400 K, its temperature and phase are **unresolved**;
if nitrogen is unresolved, its expansion work and internal-energy split
are also unresolved and the allocated heat remains a ledger reservoir.
The cutoff bounds the approximation; it does not assert a phase transition
at 400 K. For any nonzero impact, shock pressure and shock temperature
are unsupported: the ambient-pressure thermal bookkeeping is not a shock
equation of state and must not be interpreted as a planetary prediction.

There is no validated direct graphite + nitrogen reaction mechanism in
this experiment. Its rate is unavailable, not zero or a guessed value;
the C and N inventories remain unchanged even at high impact energy.
Real high-pressure/high-temperature chemistry would require a separately
validated mechanism, reaction rates, phase applicability and shock model.

Reference data and context:
- [NIST Chemistry WebBook: nitrogen gas thermochemistry](https://webbook.nist.gov/cgi/cbook.cgi?ID=C7727379&Mask=1)
  (molar mass and heat capacity; ideal-gas approximation here).
- [WebElements: nitrogen thermochemistry](https://winter.group.shef.ac.uk/webelements/nitrogen/thermochemistry.html)
  (normal boiling point and vaporization enthalpy; its value is per mole
  of N atoms, so multiply by two for N₂).
- [NIST Chemistry WebBook: carbon](https://webbook.nist.gov/cgi/cbook.cgi?ID=C7782425&Mask=2)
  (graphite thermochemical data; constant heat capacity here is rounded).
- [Nitrogen properties](https://fluidprops.com/fluids/nitrogen/)
  (saturated-liquid density and liquid heat capacity).

## Reactive Surface field

The separate **Reactive Surface** experiment demonstrates a reusable,
bounded 2D reaction-transport field. It is an abstract mesoscopic model,
not experimentally verified chemistry, molecular simulation, or another
Gray–Scott visualization. A deterministic seed initializes local
heterogeneity; each fixed step transports mobile A/B and applies local
substrate dissolution and reversible AB precipitation. The operator
order is diffusion, substrate dissolution, then net precipitation or
deposit dissolution. Closed boundaries use zero-flux neighbors;
reservoir boundaries use fixed A/B concentrations and record net exchange.

Each cell stores mobile A, mobile B, solid substrate A, and solid deposit
AB as mol/m². Dissolution transfers substrate A to mobile A. Precipitation
transfers equal amounts of mobile A and B into AB; dissolution of AB
returns equal amounts of A and B. These transfers conserve each component.
The exported ledger tracks initial inventory plus signed boundary exchange,
and reports balance errors. Molar masses convert component amounts to
material mass; the displayed defaults correspond to Fe and O atomic masses
for unit scaling, but the model deliberately does not name a chemical
species or claim a particular real reaction.

The explicit 2D five-point diffusion update requires
`dt × max(D) / cellSize² ≤ 0.25`. Diffusion coefficients have units m²/s;
mobile and solid inventories are mol/m². Substrate and deposit dissolution
constants are s⁻¹, and the bimolecular precipitation constant is
m²/(mol s). First-order reaction rates are limited to at most 20% of
available material per step (with a conservative worst-case 400 K check
for first-order constants); bimolecular precipitation is capped at 20% of
each available mobile component per step. These positivity safeguards
are stability bounds, not a proof of kinetic accuracy. Moisture
is a unitless local multiplier. Temperature applies an assumed Q10 of 2
per 20 K, bounded to 200–400 K; no heat transport, reaction enthalpy,
fluid flow, stress, charge, or microscopic kinetics are simulated.
Material densities and porosities turn conserved solid inventories into
estimated thickness and bulk porosity, so dissolution lowers topography
and precipitation raises it. Those parameters and process rules are
stylized, not calibrated predictions.

The fixed 48×48 browser view computes at most one simulation step every
125 ms while playing, starts paused, supports single steps, and exports
the current fields, parameters and balance ledger. Further process
operators—such as explicit oxidation, phase separation, electrochemistry,
crystal growth, heat transport and mechanics—need their own documented
species balances, units and validations before being added.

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
