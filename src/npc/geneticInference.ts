/**
 * A proof case for reductionist theorizing: can an inference process,
 * given only observable breeding OUTCOMES (never the hidden mechanism
 * that produced them), recover (a) which of several real inheritance
 * rules this engine's genetics machinery is actually using, and (b) a
 * genuinely hidden free parameter of that rule (a mutation rate it was
 * never told)?
 *
 * This is deliberately scoped to coreSystem (the one real binary,
 * particulate trait reproduction.ts already supports) rather than
 * chemistry/atoms -- named in this project's design discussion as the
 * more tractable near-term target, because the discrete-inheritance
 * machinery to generate real data from already exists and is already
 * tested (see reproduction.ts), rather than needing a new substrate
 * built just to have something to infer about. It is also, concretely,
 * the same historical shape of problem Mendel solved: observe breeding
 * outcomes, infer that a discrete factor is segregating, and estimate
 * properties of that factor from ratios in the outcomes -- not from
 * seeing the factor itself.
 *
 * Every breeding record below is produced by calling the REAL,
 * already-tested `produceOffspring` (reproduction.ts) -- never a
 * reimplementation of its inheritance logic -- so a gap between this
 * module's hypotheses and the true mechanism would be a genuine
 * mismatch, not an artifact of two parallel implementations drifting
 * apart. The inference functions below are never told which mode
 * generated a given dataset; `generateBreedingDataset`'s `mode`
 * parameter exists only on the data-GENERATING side, used by tests to
 * check the inferred answer against known ground truth.
 *
 * Only crosses where the two parents' coreSystem actually DISAGREE
 * carry any information about which inheritance rule is operating --
 * if both parents already agree, every rule here predicts the same
 * outcome, so an agreeing cross can never distinguish them. This is
 * not a limitation specific to this module: it is the same reason real
 * Mendelian crosses are chosen between visibly different phenotypes
 * rather than identical ones. `generateBreedingDataset` always
 * produces disagreeing crosses for exactly this reason;
 * `inferInheritanceMechanism` also filters defensively, so it behaves
 * correctly on any dataset, hand-built or future, not only ones this
 * module generated itself.
 */

import type { RngStream } from "@core/rng";
import type { FieldChannelName, IndividuatedGlob } from "@core/types";
import type { LecaCandidateNiche } from "@biology/leca";
import type { Organism, SexualReproductionCandidate } from "@biology/sexual-reproduction";
import { produceOffspring, type ProduceOffspringOptions, type ReproductionField } from "@biology/reproduction";
import { bernoulliLogLikelihood, compareHypotheses, type Hypothesis, type ModelComparisonResult } from "./modelComparison";

export interface BreedingObservation {
  readonly sizeA: number;
  readonly sizeB: number;
  readonly coreA: "A" | "B";
  readonly coreB: "A" | "B";
  readonly offspringCore: "A" | "B";
}

/** Which of reproduction.ts's three real inheritance regimes generates
 * one dataset -- used only by the data-generating side; never visible
 * to the inference side. */
export type InheritanceMode =
  | { readonly kind: "default" } // deterministic: larger parent's coreSystem always wins
  | { readonly kind: "blend" } // size-weighted probabilistic draw, no mutation
  | { readonly kind: "discrete"; readonly mutationRate: number }; // size-weighted draw plus an independent flip at this rate

// coreSystem inheritance never reads dominantChannel; fixed to one
// valid value so every constructed glob is well-formed without
// pretending this field carries meaning here.
const DOMINANT_CHANNEL: FieldChannelName = "density";

function makeGlob(id: number, x: number, size: number): IndividuatedGlob {
  return { id, centroidX: x, centroidY: 0, size, dominantChannel: DOMINANT_CHANNEL, stability: 0.5 };
}

function makeNiche(globId: number, coreSystem: "A" | "B"): LecaCandidateNiche {
  return { globId, coreSystem, shellSystem: coreSystem === "A" ? "B" : "A" };
}

function optionsFor(mode: InheritanceMode, rng: RngStream): ProduceOffspringOptions {
  if (mode.kind === "default") return {};
  if (mode.kind === "blend") return { genetics: { rng } };
  return { genetics: { rng, inheritance: "discrete", mutationRate: mode.mutationRate } };
}

/** Breeds one (sizeA, coreA) x (sizeB, coreB) pair through the real
 * `produceOffspring`, returning the resulting coreSystem. */
export function breedOne(
  sizeA: number,
  coreA: "A" | "B",
  sizeB: number,
  coreB: "A" | "B",
  mode: InheritanceMode,
  rng: RngStream,
): BreedingObservation {
  const globA = makeGlob(1, 0, sizeA);
  const globB = makeGlob(2, 1, sizeB);
  const nicheA = makeNiche(1, coreA);
  const nicheB = makeNiche(2, coreB);
  const field: ReproductionField = { resolution: 4, globs: [globA, globB] };
  const organismA: Organism = { memberGlobIds: [1] };
  const organismB: Organism = { memberGlobIds: [2] };
  const candidate: SexualReproductionCandidate = { organismA, organismB, distance: 1 };
  const offspring = produceOffspring(candidate, field, [nicheA, nicheB], optionsFor(mode, rng));
  return { sizeA, sizeB, coreA, coreB, offspringCore: offspring.coreSystem };
}

/**
 * Breeds `count` independent, always-disagreeing crosses under one
 * hidden `mode`, with relative parent sizes spread across a real range
 * (1..10) -- a flat spread is what makes the size-weighted-draw
 * hypothesis distinguishable from pure chance at all; if every cross
 * used near-identical sizes, "size-weighted" and "coin-flip" would
 * predict almost the same thing and no amount of data could tell them
 * apart.
 */
export function generateBreedingDataset(count: number, mode: InheritanceMode, rng: RngStream): BreedingObservation[] {
  // CORRECTED (see docs/ARCHITECTURE.md's retraction entry): two named
  // children split off ONCE, not per-index. This was originally
  // written up as a confirmed fix for a real RNG child-derivation
  // correlation bug, based on a 3-seed comparison where this
  // construction's recovered mutation rate looked less biased than an
  // alternative that derived each per-observation size and breeding
  // draw as siblings of the same parent sharing the same numeric-
  // suffix label (`size-a-${i}`, `breed-${i}`). A properly powered
  // re-test (100 seeds, paired by seed, n=2000) found NO significant
  // difference between the two constructions (mean paired difference
  // in recovered mu = 0.0019, SE = 0.0035, t = 0.54) -- the original
  // 3-seed comparison was almost certainly ordinary small-sample noise
  // in a known-noisy estimator (see fitMutationRate's own docs on
  // sample-size-dependent detection), not a structural RNG defect.
  // This two-stream split is kept anyway as a harmless labeling
  // convention (one less path where two different purposes could ever
  // collide on the same index-derived label), NOT as a confirmed bug
  // fix -- stated honestly rather than left to imply a defect that
  // didn't hold up under more scrutiny.
  const sizes = rng.child("sizes");
  const breeding = rng.child("breeding");
  const records: BreedingObservation[] = [];
  for (let i = 0; i < count; i++) {
    const sizeA = 1 + sizes.child(`a${i}`).next() * 9;
    const sizeB = 1 + sizes.child(`b${i}`).next() * 9;
    records.push(breedOne(sizeA, "A", sizeB, "B", mode, breeding.child(`${i}`)));
  }
  return records;
}

/** Fits the one free parameter of the "size-weighted-with-mutation"
 * hypothesis (see module exports below) by a plain grid search over its
 * only meaningful range. Derivation: if W ~ Bernoulli(w) is the
 * unmutated size-weighted draw's own outcome (w = sizeA/(sizeA+sizeB)),
 * and a mutation flips it with independent probability mu, the final
 * outcome R satisfies P(R=A) = w*(1-mu) + (1-w)*mu = w + mu*(1-2w) --
 * clamped-boundary-free (a genuine probability for any w in [0,1] and
 * mu in [0,0.5]), so a 1-D grid search over mu in [0, 0.5] is sufficient
 * and simple, deterministic, and transparent -- a more sophisticated
 * continuous optimizer wasn't needed to get this working and so isn't
 * used here. */
function fitMutationRate(observations: readonly BreedingObservation[]): { mutationRate: number; logLikelihood: number } {
  const outcomes = observations.map((o) => o.offspringCore === o.coreA);
  const baseWeights = observations.map((o) => o.sizeA / (o.sizeA + o.sizeB));
  const STEPS = 1000;
  let best = { mutationRate: 0, logLikelihood: -Infinity };
  for (let i = 0; i <= STEPS; i++) {
    const mu = (i / STEPS) * 0.5;
    const predicted = baseWeights.map((w) => w * (1 - 2 * mu) + mu);
    const logLikelihood = bernoulliLogLikelihood(outcomes, predicted);
    if (logLikelihood > best.logLikelihood) best = { mutationRate: mu, logLikelihood };
  }
  return best;
}

export interface InferredMechanism {
  readonly comparison: ModelComparisonResult;
  /** The mutation rate the "size-weighted-with-mutation" hypothesis
   * fit to the data -- 0 if a different hypothesis won the comparison
   * (there's no meaningful "recovered rate" from a hypothesis that
   * doesn't have one). */
  readonly recoveredMutationRate: number;
}

/**
 * The actual inference: given only breeding observations (never told
 * which InheritanceMode produced them), decide which of four candidate
 * explanations best fits -- and if the mutation-aware one wins, report
 * the hidden mutation rate it recovered.
 *
 * The four hypotheses compared, in the same spirit as the real
 * alternatives Mendel's own data had to be checked against (a 3:1
 * ratio vs. a 1:1 ratio vs. continuous blending):
 *  - "deterministic-larger-wins": the larger parent's coreSystem always
 *    wins (reproduction.ts's own DEFAULT behavior, with no genetics
 *    option at all).
 *  - "coin-flip": a 50/50 draw regardless of either parent's size --
 *    the null hypothesis, included so "some real pattern exists at
 *    all" is itself a tested claim, not assumed.
 *  - "size-weighted": P(A's coreSystem wins) = sizeA/(sizeA+sizeB),
 *    with no mutation (reproduction.ts's "blend" genetics mode, which,
 *    for this one categorical trait specifically, already uses this
 *    exact size-weighted draw).
 *  - "size-weighted-with-mutation": the same size-weighted draw, plus
 *    an independently fitted residual flip-rate mu (reproduction.ts's
 *    "discrete" genetics mode).
 * The first three have zero free parameters (fixed functional forms);
 * the fourth has exactly one (mu), fit by `fitMutationRate`. BIC's
 * complexity penalty is what keeps the fourth from winning by default
 * just because an extra free parameter can never fit WORSE than fixing
 * it at zero -- it only wins when that extra freedom earns back more
 * likelihood than its own penalty costs.
 */
export function inferInheritanceMechanism(observations: readonly BreedingObservation[]): InferredMechanism {
  const informative = observations.filter((o) => o.coreA !== o.coreB);
  if (informative.length === 0) {
    throw new Error(
      "inferInheritanceMechanism: no informative (parent-disagreeing) crosses in this dataset -- " +
        "every cross here had both parents already agree, which carries no information about which " +
        "inheritance rule produced it.",
    );
  }
  const outcomes = informative.map((o) => o.offspringCore === o.coreA);
  const baseWeights = informative.map((o) => o.sizeA / (o.sizeA + o.sizeB));
  const fittedMutation = fitMutationRate(informative);

  const hypotheses: readonly Hypothesis<BreedingObservation>[] = [
    {
      name: "deterministic-larger-wins",
      numParameters: 0,
      logLikelihood: () =>
        bernoulliLogLikelihood(
          outcomes,
          informative.map((o) => (o.sizeA > o.sizeB ? 1 : o.sizeA < o.sizeB ? 0 : 0.5)),
        ),
    },
    {
      name: "coin-flip",
      numParameters: 0,
      logLikelihood: () => bernoulliLogLikelihood(outcomes, informative.map(() => 0.5)),
    },
    {
      name: "size-weighted",
      numParameters: 0,
      logLikelihood: () => bernoulliLogLikelihood(outcomes, baseWeights),
    },
    {
      name: "size-weighted-with-mutation",
      numParameters: 1,
      logLikelihood: () => fittedMutation.logLikelihood,
    },
  ];

  const comparison = compareHypotheses(informative, hypotheses);
  const recoveredMutationRate = comparison.bestByBic === "size-weighted-with-mutation" ? fittedMutation.mutationRate : 0;
  return { comparison, recoveredMutationRate };
}
