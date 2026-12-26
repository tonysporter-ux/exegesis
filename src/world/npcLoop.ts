/**
 * NPC population loop — the first real, multi-tick stepping function
 * for `WorldState` (src/world/index.ts). Every prior NPC-level module
 * this project has built (disposition.ts, heredityBelief.ts,
 * ecologyBelief.ts, foragingStrategy.ts/foragingTradition.ts) computes
 * belief or action for ONE encounter or ONE attempt at a time; nothing
 * before this module has ever advanced a whole population through
 * successive ticks, and `world/index.ts`'s own `simulateDay` has been a
 * complete no-op stub since it was written (see that module's header
 * on why: no location/settlement substrate exists yet to ground
 * individual "deeds" in).
 *
 * This module does NOT build that substrate. It is deliberately the
 * minimal thing that advances `WorldState.tick` and actually calls the
 * real foraging/tradition functions already built and verified
 * tonight, with the ONE substrate-like concept it needs --
 * "neighbor" -- stated plainly as an invented placeholder: every OTHER
 * Npc currently in `state.npcs` is treated as a uniformly-available
 * social-learning partner, with no notion of distance, settlement, or
 * who is actually near whom. This is the same invented simplification
 * every throwaway sweep tonight already used (see
 * foragingTradition.ts's own header); the only thing new here is
 * packaging it into a real, committed, WorldState-stepping function
 * rather than leaving it in /tmp scripts.
 *
 * Per-tick sequence (`stepNpcForagingTick`):
 *  1. FORAGE PASS: every Npc independently chooses a target
 *     (`chooseExploitationTarget`, reading its own current belief),
 *     gets a real outcome (`simulateForagingAttempt`), and records it
 *     (`recordForagingAttempt`). This produces one stable, completed
 *     snapshot of the population for this tick.
 *  2. CONFORMITY PASS (only on ticks where `tick > 0 && tick %
 *     conformity.everyTicks === 0`): every Npc may attempt conformist
 *     transmission (`attemptConformistTransmission`, the increment
 *     just verified to produce real group-level divergence, unlike
 *     plain pairwise imitation), sampling neighbors from the FORAGE
 *     PASS's completed snapshot -- not from npcs already updated
 *     earlier in this same conformity pass. This is a genuine,
 *     deliberate choice (simultaneous update, not sequential
 *     interleaving): it keeps every Npc's conformity draw independent
 *     of population iteration order, exactly mirroring the convention
 *     the verification sweep below already used and checked.
 *
 * RNG architecture: each Npc gets its OWN independent child stream per
 * tick (`rng.child(`npc-${id}-${tick}`)` for foraging, a second,
 * differently-labeled child for the conformity pass), following this
 * project's own established per-entity convention
 * (gravity/accretion.ts's `rng.child(`particle-${i}`)`) rather than
 * tonight's throwaway sweeps' single shared sequential stream. This
 * was NOT assumed safe by default: a direct, controlled A/B check
 * (/tmp/isolate_rng_sharing.ts, not part of this repo) ran the SAME
 * seed values through both a shared-stream version and this
 * independent-per-npc version and found the measured conformist-
 * transmission effect is NOT an artifact of stream-sharing -- if
 * anything, independent streams showed a slightly stronger effect at
 * matched seeds (t ~= 3.35 vs t ~= 2.23 at one matched 48-seed check).
 * An earlier, less careful comparison (different seed ranges for each
 * convention, not a true matched A/B) had looked like independent
 * streams might weaken the effect -- that comparison was wrong to
 * trust and was superseded by the matched check, consistent with this
 * project's standing "never trust an unmatched small-sample
 * comparison" discipline.
 *
 * Properly powered verification at the parameters this module actually
 * ships with (equal-value synthetic targets, the real test of social
 * learning -- see foragingStrategy.ts's header on why): across 80
 * independently reseeded 16-Npc groups run for 300 ticks each, groups
 * with no conformity pass show a mean final plant/prey imbalance of
 * 3.17 (SE 0.28); groups using this module's conformity pass show 4.40
 * (SE 0.38) -- a real, statistically meaningful difference (t ~=
 * 2.62). Direction is genuinely symmetric across groups (34
 * plant-majority vs. 31 prey-majority vs. 15 ties out of 80 -- within
 * ordinary sampling noise of an even split), the same "real tradition,
 * no hidden bias" signature already established for
 * `attemptConformistTransmission` itself.
 *
 * What this does and does NOT establish: it establishes that the
 * already-verified foraging/tradition mechanics can be run as an
 * actual multi-tick population loop and still show the same real
 * group-divergence effect, with a more defensible (independent
 * per-entity) RNG convention than throwaway verification used. It does
 * NOT add location, settlement, faction, or any proximity-based
 * neighbor selection -- "neighbor" here means "every other Npc in the
 * population," full stop, an explicit placeholder for a real spatial
 * substrate this project has flagged as missing since npc/index.ts was
 * first written. It does NOT yet wire in disposition, heredity, or
 * ecology belief updates into the same tick -- this is foraging/
 * tradition only, the freshest and most directly loop-shaped of the
 * belief modules built so far.
 */

import type { RngStream } from "@core/rng";
import type { Npc } from "@core/types";
import {
  attemptConformistTransmission,
  currentForagingBelief,
  recordForagingAttempt,
  type ConformistTransmissionOptions,
} from "@npc/foragingTradition";
import { chooseExploitationTarget, simulateForagingAttempt, type ForagingEnvironment } from "@npc/foragingStrategy";
import type { WorldState } from "./index";

export interface NpcForagingLoopOptions {
  readonly environment: ForagingEnvironment;
  /** Exploration rate for `chooseExploitationTarget`, applied uniformly
   * to every Npc every tick -- a real, caller-stated free parameter,
   * not a hidden default (same discipline as `statusWeight` below). */
  readonly epsilon: number;
  readonly statusWeight: number;
  /** Conformist-transmission options, plus how often (in ticks) the
   * conformity pass runs at all -- `everyTicks: 5` means ticks
   * 5, 10, 15, ... (never tick 0, which has no beliefs yet to sample
   * from this population). */
  readonly conformity: ConformistTransmissionOptions & { readonly everyTicks: number };
}

function forageOnce(npc: Npc, options: NpcForagingLoopOptions, rng: RngStream, at: number): Npc {
  const belief = currentForagingBelief(npc, options.statusWeight);
  const target = chooseExploitationTarget(belief, { epsilon: options.epsilon }, rng);
  const outcome = simulateForagingAttempt(target, options.environment, rng);
  return recordForagingAttempt(npc, target, outcome, options.statusWeight, at);
}

/**
 * Advances `state` by exactly one tick: every Npc forages once, and (on
 * conformity-pass ticks) every Npc may additionally adopt its sampled
 * neighbors' majority foraging target. Returns a new `WorldState` with
 * `tick` incremented and `npcs` replaced -- never mutates `state` or
 * any Npc in place, same discipline as every other function in this
 * project.
 */
export function stepNpcForagingTick(state: WorldState, options: NpcForagingLoopOptions, rng: RngStream): WorldState {
  const at = state.tick;

  const afterForage = state.npcs.map((npc) => forageOnce(npc, options, rng.child(`npc-${npc.id}-${at}`), at));

  const runConformity = at > 0 && at % options.conformity.everyTicks === 0;
  const afterConformity = !runConformity
    ? afterForage
    : afterForage.map((npc) => {
        const neighbors = afterForage.filter((other) => other.id !== npc.id);
        return attemptConformistTransmission(
          npc,
          neighbors,
          options.conformity,
          options.statusWeight,
          rng.child(`npc-${npc.id}-${at}-conformity`),
          at,
        );
      });

  return { ...state, tick: at + 1, npcs: afterConformity };
}

/** Runs `stepNpcForagingTick` repeatedly, `ticks` times. A thin
 * convenience wrapper, not a different mechanism -- exported because
 * every caller of a multi-tick loop needs this exact fold, and it is
 * easy to get the `tick`-carrying accumulation subtly wrong by hand
 * (see this module's own verification scripts, which had to get this
 * right before any committed code existed). */
export function runNpcForagingTicks(state: WorldState, options: NpcForagingLoopOptions, rng: RngStream, ticks: number): WorldState {
  let next = state;
  for (let i = 0; i < ticks; i++) {
    next = stepNpcForagingTick(next, options, rng);
  }
  return next;
}
