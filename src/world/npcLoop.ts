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
 * What this established at commit time: that the already-verified
 * foraging/tradition mechanics can be run as an actual multi-tick
 * population loop and still show the same real group-divergence effect,
 * with a more defensible (independent per-entity) RNG convention than
 * throwaway verification used. It did NOT yet wire in disposition,
 * heredity, or ecology belief updates into the same tick -- this is
 * still foraging/tradition only.
 *
 * SECOND INCREMENT -- a real location substrate (src/world/sites.ts):
 * the above originally treated "neighbor" as "every other Npc in the
 * whole population," stated plainly as an invented placeholder. This
 * increment replaces that with `WorldState.siteGraph`/`siteOf` (see
 * sites.ts's header for what that substrate is and is not -- a plain
 * ring graph of named sites, not terrain or geography). The conformity
 * pass below now samples neighbors from the pupil's OWN site by
 * default, and only occasionally (`conformity.crossSiteVisitProbability`)
 * from one neighboring site instead -- mirroring the host/visitor
 * transmission split a sibling, architecturally-incompatible codebase
 * (Exegesis-one/living-exegesis-chronicle, investigated 2026-12-26, not
 * part of this repo) uses in its own, much more mature settlement
 * ecology (native-ecology.ts's `teachAccess` vs. `shareSkill`): learning
 * from your own site is common; learning from elsewhere requires an
 * actual visit, and only reaches sites the graph calls adjacent.
 *
 * An Npc with no entry in `state.siteOf` falls back to the FIRST
 * increment's behavior (every other Npc in the population is a
 * neighbor) -- this keeps every caller and test written before sites.ts
 * existed working unchanged, and is the honest thing to do for a world
 * that genuinely has no site structure configured rather than silently
 * picking a default site for everyone.
 *
 * VERIFICATION, including a real confound this increment's first attempt
 * ran straight into (/tmp/verify_sites.ts, /tmp/verify_sites2.ts,
 * /tmp/diag_sites_zero_leak.ts, /tmp/verify_sites_diffusion.ts,
 * /tmp/diag_single_site_stability.ts -- none part of this repo):
 *
 * The first attempt ran the REAL forage pass (`forageOnce` ->
 * `simulateForagingAttempt`) under a conformity pass across a 4-site, then
 * 8-site ring, on a "plant" vs. "prey" `ForagingEnvironment` solved
 * analytically from this project's own holling2/preyCatchProbability
 * formulas to have EQUAL expected value. It found no adjacency effect at
 * all -- near-100% agreement across every site, every distance, every
 * world. A direct diagnostic (crossSiteVisitProbability forced to 0, so
 * sites are fully isolated from each other with no possible leak) showed
 * the same near-universal "plant" convergence happens even with ZERO
 * cross-site contact at all: not a site-mechanism bug, but a real property
 * of `simulateForagingAttempt` itself this project had not exercised
 * before -- plant's reward is a smooth, low-variance gaussian around its
 * mean on every attempt, while prey's is a zero-inflated Bernoulli
 * (usually 0, occasionally a big payout). EQUAL MEANS, very UNEQUAL
 * VARIANCE -- a running-mean estimator fed by conformity-weighted social
 * copying converges far faster and more reliably for the low-variance
 * option, so plant wins almost every isolated population regardless of
 * the true tie in expected value. Every earlier "equal-value" foraging/
 * tradition verification in this project (foragingStrategy.ts's/this
 * module's own FIRST increment's numbers) sidestepped this by injecting
 * synthetic outcomes with MATCHED noise profiles for both targets rather
 * than calling the real environment function -- this is the first time
 * the real function was used for this kind of test, and it surfaced a
 * real, useful, previously-unexercised asymmetry, stated plainly here
 * rather than buried.
 *
 * Given that, the macro-level claim this increment actually verifies is
 * tested decoupled from that confound: using the REAL, committed
 * `conformityNeighborsOf` and `attemptConformistTransmission` directly (no
 * reimplementation, and no forage pass at all, so the variance asymmetry
 * above cannot enter), an 8-site ring was split into two firmly-seeded,
 * equal-size arcs (4 sites each) with opposite initial beliefs, then
 * stepped through repeated pure-conformity rounds only
 * (`crossSiteVisitProbability: 0.03`). A separate control (12-Npc single
 * isolated population, unanimously seeded, 60 rounds, 40 worlds) confirmed
 * a seeded population does NOT spontaneously drift on its own (0/40
 * flipped) -- so any flipping seen in the ring experiment is real
 * transmission, not noise. Splitting an 8-ring exactly in half creates TWO
 * boundaries (the ring wraps), so every site sits at hop-distance 1 or 2
 * from the nearest opposite-arc site, never farther. Measuring, at each of
 * several checkpoints, what fraction of sites had flipped away from their
 * original arc's belief (70 independently reseeded worlds, 280
 * site-observations per distance per checkpoint):
 *
 *   round 10: distance 1 (boundary) 17.9% flipped vs. distance 2
 *             (interior) 7.1% flipped -- z ~= 3.83
 *   round 15: distance 1  34.6% vs. distance 2  25.4% -- z ~= 2.40
 *   round 20: distance 1  44.3% vs. distance 2  39.3% -- z ~= 1.20
 *   round 30: distance 1  50.0% vs. distance 2  48.6% -- z ~= 0.34
 *
 * A real, statistically solid, DIRECTIONALLY CORRECT transient effect:
 * sites adjacent to the opposite tradition convert to it measurably sooner
 * than interior sites (round 10 and round 15 are each significant on their
 * own, in the predicted direction). By round 30 the gap has washed out to
 * an even split at both distances -- on this small, fully-connected ring,
 * ANY nonzero cross-site leak eventually homogenizes the WHOLE population
 * to one tradition or the other (which one is a 50/50 coin flip per
 * world), the same "given enough time, a connected graph converges" result
 * the first (confounded) attempt's final-tick-only measurements had
 * already run into without realizing why. What this establishes, stated at
 * the limit of what it actually shows: the visit-bottleneck mechanism
 * measurably slows and distance-structures cultural diffusion while it is
 * still in progress; it does not, and was never going to, prevent
 * eventual full homogenization on a small, connected graph with any
 * positive leak rate -- that would need either a disconnected graph (no
 * leak at all, a different and much less interesting claim) or a much
 * larger/sparser one than this project has built yet.
 *
 * FOURTH INCREMENT -- hunger-drive-modulated exploration
 * (`@npc/driveBelief`): the first use, anywhere in this project, of the
 * drive-web engine ported from a separate workspace
 * (`src/ecology/driveWeb.ts`, see its own header for provenance). An
 * Npc's per-tick exploration rate (`chooseExploitationTarget`'s
 * `epsilon`) is, when `options.hungerDrive` is set, no longer flat --
 * it is shrunk toward 0 as that Npc's own recent foraging history shows
 * an acute energy deficit (see `driveBelief.ts`'s `energyMarginOf` and
 * `driveModulatedEpsilon` for the exact, explicitly-invented mapping),
 * and left essentially unchanged while that Npc is in comfortable
 * surplus. This is deliberately a SINGLE-axis use of a multi-axis-
 * capable engine -- see `driveBelief.ts`'s header for why adding more
 * axes (safety, reproduction, etc.) is not attempted here: this project
 * has no other drive-relevant mechanics yet to ground them in.
 * `hungerDrive` is optional, defaulting to entirely absent, exactly
 * mirroring the SECOND INCREMENT's `siteOf`-fallback precedent above --
 * every caller/test written before this increment existed keeps working
 * completely unchanged.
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
import { driveModulatedEpsilon, hungerDriveUrgency, type HungerDriveOptions } from "@npc/driveBelief";
import type { WorldState } from "./index";
import { siteNeighbors } from "./sites";

export interface NpcForagingLoopOptions {
  readonly environment: ForagingEnvironment;
  /** Exploration rate for `chooseExploitationTarget`, applied uniformly
   * to every Npc every tick -- a real, caller-stated free parameter,
   * not a hidden default (same discipline as `statusWeight` below).
   * This is the BASE rate: if `hungerDrive` is set, each Npc's actual
   * per-tick epsilon is this value run through `driveModulatedEpsilon`
   * (see that function's header) rather than used flat. */
  readonly epsilon: number;
  readonly statusWeight: number;
  /** FOURTH INCREMENT -- optional: when set, each Npc's per-tick
   * exploration rate is modulated by its own current hunger urgency
   * (see `@npc/driveBelief`'s header for what this does and does not
   * establish) instead of using `epsilon` flat. Omitted entirely by
   * default, exactly mirroring `siteOf`'s own optional-with-honest-
   * fallback precedent (SECOND INCREMENT, above): every caller and
   * test written before this increment existed keeps working
   * completely unchanged. */
  readonly hungerDrive?: HungerDriveOptions;
  /** Conformist-transmission options, plus how often (in ticks) the
   * conformity pass runs at all -- `everyTicks: 5` means ticks
   * 5, 10, 15, ... (never tick 0, which has no beliefs yet to sample
   * from this population). Also carries `crossSiteVisitProbability`
   * (see this module's header, SECOND INCREMENT): the chance a given
   * Npc's conformity draw this tick samples from one neighboring site's
   * population instead of its own. */
  readonly conformity: ConformistTransmissionOptions & {
    readonly everyTicks: number;
    readonly crossSiteVisitProbability: number;
  };
}

/** The neighbor pool `npc` draws its conformity sample from this tick:
 * same-site population by default; one random adjacent site's population
 * on a successful visit roll; every OTHER Npc in the whole population if
 * `npc` has no site recorded at all (pre-sites fallback, see this
 * module's header). Reads `population` (the forage pass's completed
 * snapshot) rather than `state.npcs`, matching the existing simultaneous-
 * update discipline. */
export function conformityNeighborsOf(
  npc: Npc,
  population: readonly Npc[],
  state: WorldState,
  crossSiteVisitProbability: number,
  rng: RngStream,
): readonly Npc[] {
  const homeSite = state.siteOf[npc.id];
  if (homeSite === undefined) {
    return population.filter((other) => other.id !== npc.id);
  }

  const visiting = rng.next() < crossSiteVisitProbability;
  const neighborSites = siteNeighbors(state.siteGraph, homeSite);
  const sourceSite = visiting && neighborSites.length > 0 ? rng.pick(neighborSites) : homeSite;

  return population.filter((other) => other.id !== npc.id && state.siteOf[other.id] === sourceSite);
}

function forageOnce(npc: Npc, options: NpcForagingLoopOptions, rng: RngStream, at: number): Npc {
  const belief = currentForagingBelief(npc, options.statusWeight);
  const epsilon =
    options.hungerDrive === undefined
      ? options.epsilon
      : driveModulatedEpsilon(options.epsilon, hungerDriveUrgency(npc, at, options.hungerDrive));
  const target = chooseExploitationTarget(belief, { epsilon }, rng);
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
        const conformityRng = rng.child(`npc-${npc.id}-${at}-conformity`);
        const neighbors = conformityNeighborsOf(
          npc,
          afterForage,
          state,
          options.conformity.crossSiteVisitProbability,
          conformityRng,
        );
        return attemptConformistTransmission(
          npc,
          neighbors,
          options.conformity,
          options.statusWeight,
          conformityRng,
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
