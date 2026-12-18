/**
 * sexual-reproduction -> offspring: the first GENERATIVE rung.
 *
 * Every rung up through sexual-reproduction.ts is RECOGNITION: finding
 * a pattern already present in data the simulation already computed --
 * a reaction-diffusion field for LUCA/LECA/multicellular, a looser
 * proximity test for sexual-reproduction itself. This module is
 * categorically different. There is no field for "what two organisms
 * produce when they meet" to be read off of -- nothing in the IAS
 * substrate computes an offspring. This is the first place in the
 * biology ladder that has to GENERATE new structure rather than
 * detect existing structure, and that is flagged here explicitly
 * rather than presented as another discovery the way LUCA/LECA/
 * multicellular/sexual-reproduction each were.
 *
 * Given that, the design goal stays the same as every other rung even
 * though the method can't be identical: minimize invented, arbitrary
 * rules, and where a choice must be made, make it the same way an
 * already-established rule in this codebase makes an equivalent
 * choice, rather than inventing a new one from scratch. Two such
 * precedents this module follows directly:
 *
 *  - leca.ts's own coreSystem rule is already a deterministic
 *    "stronger signal wins" comparison (`coreA >= coreB ? "A" : "B"`).
 *    Offspring core-system inheritance here follows the identical
 *    pattern -- the larger of the two contact niches' core system
 *    wins, not a coin flip and not always-A or always-B. Ties break on
 *    stability, then (fully deterministically, never arbitrarily) on
 *    the lower glob id, so this never needs its own RNG draw.
 *  - sexual-reproduction.ts already identifies the exact pair of
 *    niches (one per organism) closest to each other -- the literal
 *    contact point an encounter was detected at. Offspring position
 *    and material are derived from THOSE TWO SPECIFIC NICHES, not
 *    organism-wide averages, because the contact niches are the only
 *    place in the data where the two organisms are actually touching.
 *    (This module re-finds that closest pair itself rather than
 *    changing sexual-reproduction.ts's return type, so the existing,
 *    already-tested detection module is left untouched.)
 *
 * Size and stability default to a plain arithmetic mean of the two
 * contact niches' own values, and coreSystem to a deterministic
 * larger-wins rule -- no invented weighting, no randomness, same as
 * every rung before this one. That default stays exactly as-is
 * (`options.genetics` omitted). Passing `options.genetics` switches to
 * a genuinely different, causally-connected-to-both-parents mode
 * instead of just a fixed formula:
 *
 *  - coreSystem is no longer always "larger parent wins". It's a
 *    weighted probabilistic draw, P(parent wins) = that parent's own
 *    size / (sizeA + sizeB) -- literally "more biological material,
 *    proportionally more likely to determine the trait", using a fact
 *    already computed (size) as the weight rather than inventing a new
 *    one. A larger parent is still favored, but no longer guaranteed,
 *    which is where real diversity across otherwise-similar encounters
 *    comes from: the same two parents can now produce offspring with
 *    either core system, not always the same one.
 *  - size and stability are each an independent weighted blend of the
 *    two parents (not always a 50/50 average) plus a small bounded
 *    random perturbation -- the mutation. Unlike the size-weighted
 *    coreSystem draw, the mutation's MAGNITUDE (`mutationMagnitude`,
 *    default 0.15 = +/-15%) is an invented free parameter: nothing in
 *    the data specifies a "correct" mutation rate, and that's said
 *    plainly here rather than dressed up as derived. The DIRECTION of
 *    blending (toward whichever parent) is still grounded in real per-
 *    parent values, only the perturbation's size is a judgment call.
 *
 * All randomness here flows through an `RngStream` the caller passes
 * in (this module's own header already requires every layer of this
 * project to avoid `Math.random()`) -- named child streams per
 * decision (`rng.child("core-inheritance")`, etc.), so a given rng
 * seed always reproduces the same offspring, and different seeds
 * produce genuinely different ones from the identical two parents.
 * Placement (where the offspring sits) is NOT affected by genetics
 * mode -- it still uses the deterministic, size-based winner purely as
 * a geometric anchor, kept as a separate concern from which trait the
 * offspring inherits.
 *
 * `produceOffspring` itself still only returns a DESCRIPTOR -- it does
 * not touch any field. `feedbackOffspring` below is the separate,
 * explicit step that actually appends the offspring into a field/LECA
 * pair so the rest of the pipeline (groupIntoOrganisms,
 * classifyMorphotype, a further findSexualReproductionCandidates pass)
 * can see it. Kept as two steps on purpose: producing an offspring and
 * deciding to commit it to a continuing world are different choices,
 * and nothing forces the second to always follow the first.
 */

import type { FieldChannelName, IndividuatedGlob } from "@core/types";
import type { RngStream } from "@core/rng";
import { toroidalMidpoint, toroidalReflect } from "./multicellular";
import type { LecaCandidateNiche } from "./leca";
import type { SexualReproductionCandidate } from "./sexual-reproduction";

/** The minimal shape every downstream consumer (groupIntoOrganisms,
 * classifyMorphotype, findSexualReproductionCandidates) actually needs
 * -- resolution/height/globs, no real channel data required. An
 * augmented field returned by `feedbackOffspring` deliberately has
 * this shape, not a full `OriginField`: there is no reaction-diffusion
 * grid for a synthetic offspring glob to exist in, the same honest
 * limitation this module's own header flags for `produceOffspring`
 * itself. Code that needs real channels (LUCA/LECA detection from
 * scratch) was never meant to run on an augmented field -- the
 * offspring already carries its own coreSystem, computed once at
 * production time, precisely so that re-detection is never needed. */
export interface AugmentedField {
  readonly resolution: number;
  readonly height?: number;
  readonly globs: readonly IndividuatedGlob[];
}

export interface Offspring {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly stability: number;
  readonly coreSystem: "A" | "B";
  readonly dominantChannel: FieldChannelName;
  /** The two actual parent niches (one per organism) this offspring
   * was derived from -- the real contact point, not an average over
   * every niche in either organism. */
  readonly parentNicheIds: readonly [number, number];
  /** Only present (and only ever non-empty) under
   * `genetics.inheritance: "discrete"` -- which traits had a genuine
   * mutation EVENT fire for this specific offspring, tracked directly
   * rather than inferred after the fact (inference is unreliable for
   * coreSystem: a mutated A->B flip is bit-identical to an unmutated
   * inheritance from a B parent, so "did it mutate" has to be recorded
   * at the point of the decision, not reconstructed from the result).
   * Absent under "blend"/default, where "did a mutation happen" isn't
   * a well-defined discrete question (blend mode perturbs every
   * offspring, every trait, by construction). */
  readonly mutatedTraits?: readonly ("size" | "stability" | "coreSystem" | "compatibilityAllele")[];
  /** Only present when both parent niches carry a
   * `compatibilityAllele` (see leca.ts) AND `genetics.inheritance` is
   * "discrete" with `genetics.compatibilityAlleleSpaceSize` set.
   * Inherited wholesale from one parent (same size-weighted draw as
   * every other discrete trait), then independently subject to its
   * own mutation event -- but unlike coreSystem's binary A<->B flip,
   * a mutation here draws a genuinely fresh allele from the space
   * (there's no fixed complement to flip to for an N-ary trait),
   * modelling how Fu/HC itself keeps generating new alleles rather
   * than cycling between two fixed states. */
  readonly compatibilityAllele?: number;
  /** Only present when both parent niches carry a `lightMetabolism`
   * value (see leca.ts). Unlike compatibilityAllele, this is ALWAYS a
   * weighted blend of both parents plus a bounded mutation jitter
   * (clamped to [0,1]) -- regardless of `genetics.inheritance` mode,
   * and even in DEFAULT mode (no `options.genetics` at all, where it's
   * a plain unweighted mean, same as size/stability's own default
   * behavior) -- because it's a continuous dial, not a particulate
   * identity trait, so there is no meaningful "inherited wholesale
   * from one parent" version of it the way coreSystem has. */
  readonly lightMetabolism?: number;
}

export interface ReproductionField {
  readonly resolution: number;
  readonly height?: number;
  readonly globs: readonly IndividuatedGlob[];
}

export interface ProduceOffspringOptions {
  /** "midpoint" (default): offspring sits exactly between its two
   * parent niches -- the most neutral choice, and the one the
   * bridging survey (see docs/ARCHITECTURE.md) found reconnects its
   * own two parent organisms into one 90.3% of the time, because
   * sitting midway is -- by the same proximity rule that detected the
   * parents as separate organisms in the first place -- usually close
   * enough to both to re-link them.
   * "offset-past-winner": offspring is placed by reflecting the LOSING
   * parent (the one whose core system did NOT win) through the
   * WINNING parent -- i.e. the same distance past the winner as the
   * loser was before it, in the same direction. This doesn't invent a
   * new, separate notion of "winner": it reuses the exact winner
   * already computed for coreSystem inheritance, rather than adding a
   * second, independent rule for which side to favor. The result is
   * roughly twice as far from the losing parent as the midpoint would
   * be, and farther from the winning parent too (one full parent-gap
   * beyond it), making it more likely -- not guaranteed -- to fall
   * outside both parents' proximity range and stand as a genuinely
   * separate organism. */
  readonly placement?: "midpoint" | "offset-past-winner";
  /** Omit for the original deterministic average/larger-wins behavior.
   * Pass to get real, seed-reproducible diversity. See this module's
   * header comment for the full rationale, and `inheritance`'s own
   * doc comment below for the choice between the two modes. */
  readonly genetics?: {
    readonly rng: RngStream;
    /** Max mutation magnitude as a fraction of the inherited value
     * (0.15 = the mutated value can land up to +/-15% away from
     * whichever parent's value it started from). An invented free
     * parameter -- see header comment. Used by both inheritance
     * modes. */
    readonly mutationMagnitude?: number;
    /** "blend" (default, kept only for backward compatibility with
     * every existing tested/documented result that already used it):
     * every offspring's size/stability is a continuous weighted
     * average of both parents, PLUS a guaranteed small perturbation
     * on every single offspring. This is, literally, "blending
     * inheritance" -- the pre-Mendelian model that real genetics
     * itself rejected, for a specific, well-established reason: under
     * continuous blending, every generation's offspring regresses
     * toward the parental average, so population variance shrinks
     * generation over generation regardless of how much "mutation"
     * noise is layered on top. It's not a style choice; it's a known
     * structural problem with the model.
     * "discrete": real particulate (Mendelian-style) inheritance.
     * size, stability, and the linked (coreSystem, dominantChannel)
     * pair are each independently assorted -- inherited WHOLESALE
     * from one parent, chosen via the same size-weighted draw this
     * module already established for coreSystem (P(parent wins) =
     * that parent's own size / (sizeA + sizeB)), reused for every
     * trait rather than inventing per-trait weights. A trait is then
     * left as an exact, unmutated copy of its source parent's value
     * UNLESS a genuine discrete mutation event fires for that trait
     * (probability `mutationRate`, independently per trait) -- most
     * offspring, most traits, are exact copies of one parent, which
     * is what actually preserves population variance across
     * generations instead of collapsing it toward a mean. */
    readonly inheritance?: "blend" | "discrete";
    /** Only used when inheritance === "discrete": probability (0..1)
     * that a given trait mutates at all, independently per trait, per
     * offspring. Default 0.1 -- an invented free parameter, same
     * honesty as mutationMagnitude: nothing in this project's data
     * specifies a "correct" mutation rate. For the categorical
     * coreSystem trait, "mutation" means flipping to the other system
     * outright (A<->B) rather than a bounded numeric perturbation,
     * since there's no continuous scale between them to perturb
     * along. */
    readonly mutationRate?: number;
    /** Only used when inheritance === "discrete": the size of the
     * allele space `compatibilityAllele` is drawn from when it
     * mutates (see leca.ts's `assignCompatibilityAlleles` for the
     * same space used to seed ORIGINAL niches -- pass the identical
     * value here so offspring mutations draw from the same space the
     * world started with, not a differently-sized one). Omitted
     * (default): compatibilityAllele is left completely untouched --
     * copied through unchanged from whichever parent wins the normal
     * discrete-inheritance draw, with no mutation roll at all, same
     * as any trait this module doesn't know about. This keeps the
     * option fully opt-in: existing callers that never set this see
     * no behavior change whatsoever. */
    readonly compatibilityAlleleSpaceSize?: number;
  };
}

const DEFAULT_MUTATION_MAGNITUDE = 0.15;
const DEFAULT_MUTATION_RATE = 0.1;
const MIN_OFFSPRING_SIZE = 1;

/**
 * Produces the offspring of one detected sexual-reproduction encounter.
 * `candidate` must be one of `findSexualReproductionCandidates`'s own
 * results (or built the same way) -- this re-finds which specific pair
 * of niches, one from each organism, is closest, since that pair isn't
 * part of `SexualReproductionCandidate` itself.
 *
 * Throws if the two organisms share no valid niche pair with LECA data
 * for both sides -- that would mean `candidate` wasn't actually
 * produced from this `field`/`lecaCandidates` pair.
 */
export function produceOffspring(
  candidate: SexualReproductionCandidate,
  field: ReproductionField,
  lecaCandidates: readonly LecaCandidateNiche[],
  options: ProduceOffspringOptions = {},
): Offspring {
  const { resolution } = field;
  const height = field.height ?? resolution;
  const globById = new Map(field.globs.map((g) => [g.id, g]));
  const lecaById = new Map(lecaCandidates.map((c) => [c.globId, c]));

  let bestDistance = Infinity;
  let bestA: number | undefined;
  let bestB: number | undefined;
  for (const idA of candidate.organismA.memberGlobIds) {
    const a = globById.get(idA);
    if (!a) continue;
    for (const idB of candidate.organismB.memberGlobIds) {
      const b = globById.get(idB);
      if (!b) continue;
      const dx = Math.min(Math.abs(a.centroidX - b.centroidX), resolution - Math.abs(a.centroidX - b.centroidX));
      const dy = Math.min(Math.abs(a.centroidY - b.centroidY), height - Math.abs(a.centroidY - b.centroidY));
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestA = idA;
        bestB = idB;
      }
    }
  }
  if (bestA === undefined || bestB === undefined) {
    throw new Error(
      "produceOffspring: no niche pair found between the two organisms -- was this candidate actually produced from this field?",
    );
  }

  const parentA = globById.get(bestA)!;
  const parentB = globById.get(bestB)!;
  const lecaA = lecaById.get(bestA);
  const lecaB = lecaById.get(bestB);
  if (!lecaA || !lecaB) {
    throw new Error("produceOffspring: both contact niches must have LECA data (coreSystem) to produce an offspring.");
  }

  // The "placement winner" -- purely geometric, used only to anchor
  // offset-past-winner placement. Deterministic regardless of
  // `options.genetics`, so WHERE an offspring sits never depends on a
  // random draw, only WHAT it inherits does.
  let placementWinner: { glob: IndividuatedGlob; leca: LecaCandidateNiche };
  let placementLoser: { glob: IndividuatedGlob; leca: LecaCandidateNiche };
  if (parentA.size !== parentB.size) {
    [placementWinner, placementLoser] = parentA.size > parentB.size
      ? [{ glob: parentA, leca: lecaA }, { glob: parentB, leca: lecaB }]
      : [{ glob: parentB, leca: lecaB }, { glob: parentA, leca: lecaA }];
  } else if (parentA.stability !== parentB.stability) {
    [placementWinner, placementLoser] = parentA.stability > parentB.stability
      ? [{ glob: parentA, leca: lecaA }, { glob: parentB, leca: lecaB }]
      : [{ glob: parentB, leca: lecaB }, { glob: parentA, leca: lecaA }];
  } else {
    [placementWinner, placementLoser] = bestA <= bestB
      ? [{ glob: parentA, leca: lecaA }, { glob: parentB, leca: lecaB }]
      : [{ glob: parentB, leca: lecaB }, { glob: parentA, leca: lecaA }];
  }

  let size: number;
  let stability: number;
  let traitSource: { glob: IndividuatedGlob; leca: LecaCandidateNiche };
  // Only set in discrete mode -- lets coreSystem flip under mutation
  // without needing a synthetic LecaCandidateNiche object for the
  // flipped value. Kept separate from traitSource.leca.coreSystem,
  // which blend/default mode still use unchanged.
  let discreteCoreSystem: "A" | "B" | undefined;
  let discreteCompatibilityAllele: number | undefined;
  const mutatedTraits: ("size" | "stability" | "coreSystem" | "compatibilityAllele")[] = [];

  if (options.genetics?.inheritance === "discrete") {
    const { rng } = options.genetics;
    const mutationMagnitude = options.genetics.mutationMagnitude ?? DEFAULT_MUTATION_MAGNITUDE;
    const mutationRate = options.genetics.mutationRate ?? DEFAULT_MUTATION_RATE;
    // Same size-weighted draw already established for coreSystem below,
    // reused as the one assortment rule for every trait rather than
    // inventing a separate weighting per trait.
    const probabilityAWins = parentA.size / (parentA.size + parentB.size);

    // Real particulate inheritance: the trait comes WHOLLY from one
    // parent (chosen by the weighted draw), not an average of both.
    // Mutation is then a genuine, independent, comparatively rare
    // event per trait -- most offspring, most traits, are exact
    // copies, not guaranteed-jittered blends. Whether the event fired
    // is recorded directly (mutatedTraits), not inferred from the
    // result afterward.
    const inheritTrait = (valueA: number, valueB: number, label: "size" | "stability", min: number, max: number): number => {
      const sourceDraw = rng.child(`${label}-source`).next();
      const inherited = sourceDraw < probabilityAWins ? valueA : valueB;
      const mutates = rng.child(`${label}-mutates`).next() < mutationRate;
      if (!mutates) return inherited;
      mutatedTraits.push(label);
      const mutation = 1 + (rng.child(`${label}-mutation-amount`).next() * 2 - 1) * mutationMagnitude;
      return Math.min(max, Math.max(min, inherited * mutation));
    };

    size = Math.max(inheritTrait(parentA.size, parentB.size, "size", MIN_OFFSPRING_SIZE, Infinity), MIN_OFFSPRING_SIZE);
    stability = inheritTrait(parentA.stability, parentB.stability, "stability", 0, 1);

    // coreSystem + dominantChannel are treated as one linked trait
    // (same precedent as blend/default mode's single traitSource):
    // inherited wholesale from one parent, then independently subject
    // to its own mutation event -- for this categorical trait,
    // "mutation" means flipping to the other system outright (there's
    // no continuous scale between A and B to perturb along).
    const coreSourceDraw = rng.child("core-source").next();
    const coreSource = coreSourceDraw < probabilityAWins ? { glob: parentA, leca: lecaA } : { glob: parentB, leca: lecaB };
    const coreMutates = rng.child("core-mutates").next() < mutationRate;
    if (coreMutates) mutatedTraits.push("coreSystem");
    discreteCoreSystem = coreMutates
      ? (coreSource.leca.coreSystem === "A" ? "B" : "A")
      : coreSource.leca.coreSystem;
    traitSource = coreSource;

    // compatibilityAllele: same size-weighted source draw as every
    // other discrete trait here, but its own INDEPENDENT mutation
    // roll (a real trait doesn't mutate just because coreSystem did).
    // Only computed when both parents actually carry the data and the
    // caller opted in with compatibilityAlleleSpaceSize -- otherwise
    // this is a complete no-op, byte-identical to this option not
    // existing at all.
    const alleleSpaceSize = options.genetics.compatibilityAlleleSpaceSize;
    if (
      alleleSpaceSize !== undefined &&
      lecaA.compatibilityAllele !== undefined &&
      lecaB.compatibilityAllele !== undefined
    ) {
      const alleleSourceDraw = rng.child("compatibility-allele-source").next();
      const inheritedAllele = alleleSourceDraw < probabilityAWins ? lecaA.compatibilityAllele : lecaB.compatibilityAllele;
      const alleleMutates = rng.child("compatibility-allele-mutates").next() < mutationRate;
      if (alleleMutates) {
        mutatedTraits.push("compatibilityAllele");
        discreteCompatibilityAllele = Math.floor(rng.child("compatibility-allele-mutation-value").next() * alleleSpaceSize);
      } else {
        discreteCompatibilityAllele = inheritedAllele;
      }
    }
  } else if (options.genetics) {
    const { rng } = options.genetics;
    const mutationMagnitude = options.genetics.mutationMagnitude ?? DEFAULT_MUTATION_MAGNITUDE;

    const blendAndMutate = (valueA: number, valueB: number, label: string): number => {
      const t = rng.child(`${label}-blend`).next();
      const blended = valueA * t + valueB * (1 - t);
      const mutation = 1 + (rng.child(`${label}-mutation`).next() * 2 - 1) * mutationMagnitude;
      return blended * mutation;
    };

    size = Math.max(blendAndMutate(parentA.size, parentB.size, "size"), MIN_OFFSPRING_SIZE);
    stability = Math.min(1, Math.max(0, blendAndMutate(parentA.stability, parentB.stability, "stability")));

    // Weighted by real, already-computed size -- a bigger parent is
    // more likely, not certain, to pass on its core system.
    const probabilityAWins = parentA.size / (parentA.size + parentB.size);
    const draw = rng.child("core-inheritance").next();
    traitSource = draw < probabilityAWins ? { glob: parentA, leca: lecaA } : { glob: parentB, leca: lecaB };
  } else {
    size = (parentA.size + parentB.size) / 2;
    stability = (parentA.stability + parentB.stability) / 2;
    traitSource = placementWinner;
  }

  // lightMetabolism: computed the SAME way regardless of which branch
  // above ran, because (as its own doc comment on Offspring says) it's
  // always a continuous blend, never a discrete particulate draw --
  // only when both parents actually carry a value; absence on either
  // side is left alone, never defaulted.
  let lightMetabolism: number | undefined;
  if (lecaA.lightMetabolism !== undefined && lecaB.lightMetabolism !== undefined) {
    if (options.genetics) {
      const { rng } = options.genetics;
      const mutationMagnitude = options.genetics.mutationMagnitude ?? DEFAULT_MUTATION_MAGNITUDE;
      const t = rng.child("light-metabolism-blend").next();
      const blended = lecaA.lightMetabolism * t + lecaB.lightMetabolism * (1 - t);
      const mutation = 1 + (rng.child("light-metabolism-mutation").next() * 2 - 1) * mutationMagnitude;
      lightMetabolism = Math.min(1, Math.max(0, blended * mutation));
    } else {
      lightMetabolism = (lecaA.lightMetabolism + lecaB.lightMetabolism) / 2;
    }
  }

  const placement = options.placement ?? "midpoint";
  const { x, y } = placement === "offset-past-winner"
    ? toroidalReflect(placementLoser.glob.centroidX, placementLoser.glob.centroidY, placementWinner.glob.centroidX, placementWinner.glob.centroidY, resolution, height)
    : toroidalMidpoint(parentA.centroidX, parentA.centroidY, parentB.centroidX, parentB.centroidY, resolution, height);

  return {
    x,
    y,
    size,
    stability,
    coreSystem: discreteCoreSystem ?? traitSource.leca.coreSystem,
    dominantChannel: traitSource.glob.dominantChannel,
    parentNicheIds: [bestA, bestB],
    ...(options.genetics?.inheritance === "discrete" ? { mutatedTraits } : {}),
    ...(discreteCompatibilityAllele !== undefined ? { compatibilityAllele: discreteCompatibilityAllele } : {}),
    ...(lightMetabolism !== undefined ? { lightMetabolism } : {}),
  };
}

/**
 * Commits a produced offspring into a field/LECA pair, returning new
 * (not mutated) copies with one extra glob and one extra LECA
 * candidate appended -- `field.globs`/`lecaCandidates` are never
 * mutated in place, so a caller comparing before/after state always
 * sees two genuinely distinct snapshots.
 *
 * `shellSystem` is assigned as simply the opposite of `coreSystem`.
 * This is not a new, invented rule: every real LECA niche
 * `findLecaCandidateNiches` ever returns already satisfies
 * `coreSystem !== shellSystem` by construction (see leca.ts's own
 * filter) -- a LECA niche with no core/shell split at all is never a
 * real niche in this engine, so giving the offspring the one shape
 * every real niche already has is the non-arbitrary choice, not a
 * free parameter.
 *
 * The new glob's id is `max(existing ids) + 1` -- deterministic and
 * guaranteed fresh without needing an external id counter.
 */
export function feedbackOffspring(
  field: ReproductionField,
  lecaCandidates: readonly LecaCandidateNiche[],
  offspring: Offspring,
): { field: AugmentedField; lecaCandidates: readonly LecaCandidateNiche[]; newGlobId: number } {
  const newGlobId = field.globs.reduce((max, g) => Math.max(max, g.id), -1) + 1;

  const newGlob: IndividuatedGlob = {
    id: newGlobId,
    centroidX: offspring.x,
    centroidY: offspring.y,
    size: offspring.size,
    dominantChannel: offspring.dominantChannel,
    stability: offspring.stability,
  };
  const newLeca: LecaCandidateNiche = {
    globId: newGlobId,
    coreSystem: offspring.coreSystem,
    shellSystem: offspring.coreSystem === "A" ? "B" : "A",
    ...(offspring.compatibilityAllele !== undefined ? { compatibilityAllele: offspring.compatibilityAllele } : {}),
    ...(offspring.lightMetabolism !== undefined ? { lightMetabolism: offspring.lightMetabolism } : {}),
  };

  return {
    field: {
      resolution: field.resolution,
      ...(field.height !== undefined ? { height: field.height } : {}),
      globs: [...field.globs, newGlob],
    },
    lecaCandidates: [...lecaCandidates, newLeca],
    newGlobId,
  };
}
