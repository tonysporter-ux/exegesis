# Architecture decisions

This file records scoping and architecture decisions as they're made,
so they survive outside chat history. Each entry says what was decided
and why. Entries are added, not rewritten — if a decision changes
later, note the change rather than silently editing the old entry.

## Population scope: 20-30 fully-simulated NPCs per loaded town

The world can imply a much larger total population, but only one
town's worth of NPCs (20-30 people) runs at full resolution — real
knot/braid/lens depth, hundreds of small events a day, emergent
personality and testimony — at any given time. This is a deliberate
trade against the originally-discussed "500 living NPCs": at that
scale, verbatim per-NPC history becomes computationally infeasible
(500 NPCs x hundreds of events/day x years of pre-game history is
billions of raw events). Depth per person matters more than breadth
of population, so scope is capped to what can be fully resolved.

## Two-tier simulation: loaded (full) vs. background (coarse)

- **Loaded tier** — the town the player is currently in. Full
  resolution: every NPC's real history, lens, testimony.
- **Background tier** — everywhere else. Coarse resolution only:
  aggregate population, a handful of named/notable individuals, and
  macro events (trade, conflict, famine, feuds, raids forming) that
  can ripple into a loaded town. Background regions are never fully
  simulated at loaded-tier depth.

This is what makes a "dynamic whole world" compatible with only ever
fully resolving one town's population at a time.

## Persistence model: advance-forward, not fresh-regenerate, on revisit

When the player leaves a town and later returns, that town's state is
not regenerated from scratch. Its knot/lens state persists (is
serialized), and the elapsed time is simulated forward to catch the
town up to the present moment before the player re-enters. NPCs
remember the player and have lived more life in the interim. This was
chosen over fresh-regenerate specifically because an RPG where places
and relationships don't persist across visits isn't the intended
experience.

## On-demand promotion: travelers and invasions

The background tier can decide (via its own emergent rules — resource
scarcity, advantage-seeking, lack of a non-raiding taboo in a region,
etc.) that an individual or group should move into the player's
current, loaded town. When that happens:

- The individual/group is **promoted** from background to full
  resolution at that moment: their knot/braid/lens is generated
  deterministically from their home region's history, so they arrive
  as a real, consistent person (or group), not a placeholder.
- A single traveler is a cheap, routine promotion. A larger event
  (e.g. a raiding party / invasion, roughly 5-20 people) is the same
  mechanism at group scale, and is treated as a dramatic enough event
  to justify a pause/load transition — consistent with the project
  already accepting loading screens for world-gen and territory zoom,
  while explicitly avoiding any loading during ordinary movement.
- Promoted individuals are the intended mechanism for cross-regional
  cultural transmission (news, rumors, divergent customs, goods)
  without simulating the whole world at full depth.

Open gap, not yet designed: how an invasion's outcome feeds back into
history — surviving NPCs' lens shifts (trauma is already planned to
snap dispositions on major events like this), damage to the town
itself, and whether/how news of the event propagates back out to the
background tier so other regions can learn of it.

## Combat and interaction: fully emergent, no assigned stats

- **No NPC (or player) has an assigned combat stat.** Fighting
  competence is computed from an individual's actual knot history:
  real fights they've been in, who (if anyone) trained them, what
  weapons/techniques they were exposed to, injuries sustained. Someone
  who has never fought fights like someone who has never fought.
- **Fighting style/technique is regional, not universal** — it
  emerges from whatever a region's CAF tool/weapon domain and
  technology arms race actually produced, the same way architecture or
  phonemes diverge per-region, rather than existing as one global
  skill tree.
- **The player character has no special combat ability or special
  interaction system.** The player is mechanically just another agent:
  their knot starts near-empty (no simulated history in this world,
  same as how a newborn NPC's would), and any competence they develop
  comes only from what they actually do in-game (practicing, fighting,
  training under someone) — exactly the same rule applied to NPCs, not
  a separate player progression system.
- **Player and NPCs share one interaction/action system.** Moving,
  picking up objects, using and crafting tools — there is no
  player-specific action set distinct from what NPCs do; both run on
  the same underlying system.

Open gap, not yet designed: how a fight actually resolves mechanically
once two or more agents (of whatever derived competence) engage —
whether it's played out directly, resolved statistically, or both
depending on scale.

## Environment layer: strictly downstream of the IAS, simulated not sampled

- **One-way dependency.** The IAS runs once and is then frozen. A new
  `src/environment/` layer reads the IAS channels (density, energy,
  cohesion, volatility) and globs. Nothing in the environment, biology,
  or any later layer writes back into the IAS: no feed/kill/diffusion
  modulation of the IAS from outside.
- **Environment is its own deterministic simulation.** Fields such as
  heat, nutrient/resource, and terrain permeability evolve as coupled
  diffusion/reaction PDEs on a fixed `dt` and fixed grid. The IAS fields
  set sources, sinks, and diffusion coefficients directly (e.g. high
  energy = heat source, high cohesion = low permeability). The seeded RNG
  may only be used for initial conditions, never during stepping.
- **Reaction to the environment lives in `biology`.** Anything that
  grows, splits, moves, or dies in response to environment fields is
  driven by those fields through simulated rules (uptake, consumption,
  diffusion), and may feed consumption back into *environment* fields
  (co-evolution), but never into the IAS.
- **Glob identity over time.** Globs are tracked as processes: regions
  are re-detected at fixed intervals and matched across ticks by cell
  overlap, giving persistent identity with birth, merge, split, and
  death events.

### Determinism rule: no statistical actions

No layer may decide outcomes by sampling a distribution, rolling against
a probability, or applying a statistical threshold. All behavior must be
the result of stepping explicit dynamics from a seed.

Known violation to fix in the IAS (not yet changed): glob detection
currently uses z-scored cross-channel correlation and a
`mean + k * std` threshold (`FRICTION_STD_MULTIPLIER`). It should be
replaced with a fixed, physically-derived criterion (for example a
concentration threshold on V derived from the Gray-Scott reaction's own
fixed points) plus connected-component labeling. The 500-step
persistence check is already a real simulation and stays.

Open gaps, not yet designed: the exact environment field set and
coupling constants; how stability of the Gray-Scott bands interacts with
a longer-running IAS if it is ever unfrozen; per-tick cost at larger grid
sizes and how it fits the two-tier simulation.
