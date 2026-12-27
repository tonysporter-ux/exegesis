# Integration plan: the `drive-web-w1` conserved world (proposal, not a decision)

Status: **proposal for discussion, not yet decided.** Unlike
`docs/ARCHITECTURE.md`, which records decisions as they're made, this
document is explicitly a draft options memo written at Tony's request
("write a real integration plan first") before any of this code gets
ported or any direction gets chosen. If/when a direction is picked,
that decision — and only the decision, stated plainly — belongs in
`ARCHITECTURE.md`; this file can stay as the record of what was
considered and why.

## What this is about

`exegesis-unified`'s `drive-web-w1` branch contains a second, complete,
independently-built world-genesis system (`humanoid.ts` + `genesis.ts`
+ their dependency chain: `substrate.ts`, `geology.ts`, `plants.ts`,
`animals.ts`, `functional-web.ts`, `construction.ts` — roughly
7,000-8,000 lines total). This is confirmed, by actually reading the
code (not just headers), to be a genuinely sophisticated system:

- A literal 2D toroidal grid of cells, each tracking six conserved
  biogeochemical pools (CO2, O2, soil/vapor H2O, N, P, DOM) with exact
  stoichiometric photosynthesis/protein/lipid/decomposer chemistry,
  diffusion, tectonics, and hydrology — all conservation-audited to
  < 1e-9 drift.
- Plant and animal populations running through the same
  `evaluateDriveWeb` engine already ported here as
  `src/ecology/driveWeb.ts`.
- `HumanoidNpc`s running an 11-axis drive web (7 biological + 4
  social-cognitive axes), with real behavioral-ecology foraging
  decisions (risk-sensitive foraging under acute deficit, parental-
  investment-asymmetry-shaped risk tolerance), empirically-updated
  beliefs per forager (no hardcoded "progression"), and endogenous
  band standing/partner-value **inferred purely by replaying each
  NPC's own `Knot`** — using the exact same `Knot`/`recordEvent` type
  this project already has (verified byte-identical).
- `genesis.ts` orchestrates all of it through epoch gates
  (`evaluateEpochGate`) keyed on real computed conditions — tectonic
  relief, weathered sediment, an active microbial guild loop, living
  plants/animals/decomposers, mean O2 — not timers. Minimum step
  counts are only a maturation floor after the condition already
  holds.

So this is not a toy, and it is not foreign to this project's values:
it shares real code (`Knot`, `evaluateDriveWeb`) and shares the same
design conviction this project already states for itself — nothing
hardcoded, progression should emerge from real computed conditions.

## The actual tension

This project's `Npc` (`src/core/types.ts`) is:

```ts
export interface Npc {
  readonly id: string;
  readonly knot: Knot;
  readonly braid: Braid;
  readonly lens: Lens;
}
```

No mutable body/physiological state at all. Every belief, disposition,
or drive urgency used anywhere in this codebase (`driveBelief.ts`,
`foragingTradition.ts`, etc.) is a **pure, on-demand projection over
`knot.events`** — recomputed fresh on every call, nothing cached,
nothing added to the `Npc` shape. `src/world/sites.ts`'s own header is
explicit that this project has, on purpose, no real terrain/geography
yet — just a small abstract ring-graph of named sites, stated plainly
as an invented placeholder standing in for real geography, specifically
because a more mature sibling codebase's real terrain/hydrology was
investigated and found architecturally incompatible to reuse directly.

`drive-web-w1`'s `HumanoidNpc`, by contrast, carries real mutable
physiological pools (`carbPool`, `protPool`, `lipidPool`, `waterPool`,
`bodyProt`, `bodyLipid`, `health`, `shelterLevel`, ...) and lives on a
literal per-cell conserved-chemistry grid that must be stepped tick by
tick to stay exact. Its `evaluateDriveWeb` margins are computed each
tick from these pools, not from replaying a `Knot`.

These are not reconcilable by a find-and-replace. The real question is
architectural: **does EXEGESIS want a live, tick-stepped, exactly
conserved physical world as the thing the game runs on, or does it want
(as `sites.ts` currently assumes) a much lighter-weight abstract
substrate, with physical realism supplied elsewhere?**

## Three real options

### A. Make it the live substrate

Replace `sites.ts`'s abstract ring with the real conserved grid;
rewrite `Npc` to carry (or project from) real physiological pools;
step the whole `substrate → geology → plants → animals → humanoid`
chain live during play.

- Pro: real geography, real climate, real resource scarcity instead of
  an invented ring graph — directly fixes the gap `sites.ts`'s own
  header names.
- Con: this is not an increment, it's a rewrite of this project's
  core loop. Every existing belief/tradition module
  (`foragingTradition.ts`, `driveBelief.ts`, `npcLoop.ts`) assumes
  Npc has no mutable body state; all of them would need to change.
  It also commits this project's existing "20-30 fully-simulated
  NPCs per loaded town" decision (`ARCHITECTURE.md`) to a specific,
  heavy per-tick physical cost per NPC that hasn't been measured
  here.
- Open question if chosen: can `Npc`'s pools stay a *projection*
  (recomputed from a sufically detailed Knot event stream — "ate
  X carb at tick T", "burned Y energy at tick T") rather than genuine
  mutable state? That would preserve this project's one real
  architectural invariant (nothing cached, nothing exists outside the
  Knot), but at the cost of extremely high-frequency events — this
  system's inner loop (`burnHumanoidEnergy`, `assimilateHumanoidFood`)
  runs many times per NPC per tick. Not evaluated here whether that's
  tractable; it would need to be before committing to this path.

### B. Parallel, unreconciled world generator (same status as `rogersParadox.ts`, just much bigger)

Port the whole chain as its own standalone subsystem — never wired
into `Npc`/`Knot` at all, run (if ever) as its own separate simulation
with its own report/audit functions, the same "standalone lab module"
status already given to `rogersParadox.ts`/`odeTarget.ts`.

- Pro: cheapest to do honestly — verbatim port, same discipline as
  every increment so far, no design risk.
- Con: it would just sit there. Nothing in this project currently
  calls into it, and nothing says it ever will. Porting ~8,000 lines
  of code that stays permanently disconnected is a large amount of
  effort for a system nobody reads from.

### C. Pre-game world-history generator, translated once into this project's representation (tentative recommendation)

Run `genesis.ts`'s epoch-gated simulation **once, offline, before a
game's present moment begins** — not live, tick-by-tick, during play —
to produce a textured, non-arbitrary starting world: real geology,
real climate, a real reason this particular founding band is where it
is and has the skills/stores it has. Then translate that *final
state* into this project's actual representation: populate
`src/world/sites.ts`'s site graph from the grid's real terrain
features instead of a plain ring, and seed each founding `Npc`'s
`Knot` with real historical events (what this band's ancestors
actually lived through — droughts, migrations, who shared with whom)
derived from the genesis run's own recorded history, rather than
inventing placeholder backstory.

- Pro: gets the real value of this system (a believable, physically-
  grounded deep history, not an arbitrary procedural seed) without
  requiring the live game loop to ever run exact per-cell stoichiometry
  or to give `Npc` mutable body state. `Npc` stays exactly what it is
  today. This is also consistent with this project's own stated
  persistence model (`ARCHITECTURE.md`'s "advance-forward, not
  fresh-regenerate" and "on-demand promotion" sections already assume
  history happens offscreen and gets folded in as facts/events, not
  replayed physically) — this would be the same pattern pushed one
  step earlier, into pre-game history.
- Con: real work to design the translation step (what grid/genesis
  facts become which kinds of `Knot` events; how much of the humanoid
  band's lived history survives into play vs. gets summarized). Not
  attempted here — this is the open design work this option would
  require.

## What this document is NOT doing

It is not porting any code. It is not picking option A, B, or C. It
states the tension honestly and lays out what's actually at stake in
each path, because the previous increments in this chain (verbatim
ports of self-contained modules) are a different, much cheaper kind
of decision than this one, and conflating them would be dishonest
about the size of what's being proposed.
