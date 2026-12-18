/**
 * sexual-reproduction -> sapience: the fifth and, for now, final rung.
 *
 * Every earlier rung's criterion is a one-shot structural snapshot of
 * the static origin field: do enough of the right kind of niches exist,
 * close enough together, in the right arrangement. sexual-reproduction
 * is already the hardest such snapshot in this chain -- it requires
 * TWO independent multicellular organisms AND an encounter distance
 * between them (sexual-reproduction.ts) -- and the biodiversity survey
 * (docs/ARCHITECTURE.md) found that bar is already rare: across 13,500
 * surveyed seeds, the richest candidate found had exactly 3 organisms,
 * and most worlds never reach even 2. Asking for a yet-larger static
 * arrangement wouldn't track anything new about sapience specifically
 * -- it would just be "the same snapshot, but demand more of it,"
 * which is arbitrary once you're the one choosing how much more.
 *
 * What's actually different about sexual-reproduction, structurally,
 * is that it's a precondition for something that can HAPPEN, not just
 * a pattern that IS: two organisms close enough to encounter each other
 * are close enough to actually reproduce. Nothing before this rung
 * tests whether reproduction *works* -- only whether its precondition
 * exists. So the one meaningful escalation available here, grounded in
 * what the project already has rather than invented fresh, is: does
 * this world's actual reproduction machinery (reproduction.ts, already
 * built, tested, and empirically characterized earlier this project)
 * produce a genuinely NEW, independent, surviving organism when it
 * actually runs -- demonstrated reproductive succession, not mere
 * contact.
 *
 * The criterion is "the organism count after reproduction exceeds the
 * organism count before it," not a fixed absolute threshold -- and
 * that distinction was not academic. An earlier version of this module
 * used a fixed ">= 3 organisms" bar, reasoning that sexual-reproduction
 * already guarantees 2, so 3 would be the smallest count that actually
 * asks "did reproduction add something." That reasoning silently
 * assumed every world reaches sexual-reproduction with EXACTLY 2
 * organisms, which is false: findSexualReproductionCandidates only
 * requires 2 organisms close enough to encounter each other, not
 * exactly 2 total, and a world can have a third, unrelated organism
 * already present elsewhere in the field. Checked directly against
 * this project's own 103-seed survey data before shipping: 11 of 103
 * seeds already start the sexual-reproduction rung at 3 or more
 * organisms, with zero reproduction having occurred -- seed 2723
 * (this project's own richest known biodiversity candidate, see the
 * biodiversity-survey entries above) is one of them, starting and
 * staying flat at exactly 3 organisms for all 15 generations surveyed.
 * A fixed ">= 3" bar would have credited every one of those 11 seeds
 * with "reaching sapience" from pre-existing structure alone, which is
 * precisely the "mere contact" this rung exists to rule out. Comparing
 * each world against its OWN starting count, not a shared absolute
 * number, closes that gap and is the only version of this criterion
 * that actually tests what the rung claims to test.
 *
 * The placement rule is hardcoded to "offset-past-winner", not left
 * configurable, for the same reason PROXIMITY_RADII_MULTIPLIER
 * (multicellular.ts) is a constant and not a parameter: a rung's
 * criterion has to be one specific, fixed rule, or "did this world
 * reach sapience" stops being a fact about the world and becomes a
 * fact about whatever was passed in. The specific choice is not
 * arbitrary either -- it's the one empirically validated in this
 * project's own multi-generation survey (docs/ARCHITECTURE.md):
 * "midpoint" placement structurally collapses 97-98% of worlds to a
 * single organism regardless of how long it runs, which would make
 * this rung nearly unreachable for a reason that has nothing to do
 * with sapience; "offset-past-winner" is the one rule shown not to
 * collapse, reaching a stable final organism count within 2-3
 * generations in the overwhelming majority of worlds tested.
 *
 * Genetics mode (reproduction.ts's RNG-based trait variation) is
 * deliberately left OFF here: the same survey found it does not
 * improve population growth under offset-past-winner -- if anything,
 * collapse rate was very slightly higher and mean final organism count
 * very slightly lower with it on (docs/ARCHITECTURE.md's "Multi-
 * generation survey, genetics mode on" entry). There is no evidence to
 * justify preferring it for this specific question, so the simpler,
 * RNG-free default is what this rung actually runs.
 *
 * SAPIENCE_GENERATION_CAP (10) is not a tight guess either: the same
 * survey found that under offset-past-winner, a world's organism count
 * reaches its final, stable value within 2-3 generations and then holds
 * flat for the remaining 57+ generations tested (confirmed identical
 * final-count distributions at both a 15-generation cap and a
 * 60-generation cap on the same 103 seeds) -- so 10 generations is
 * generous headroom past the point where the outcome is already
 * decided, not a number chosen to make the bar easier or harder to
 * clear.
 *
 * What this rung does NOT claim: nothing here models cognition,
 * communication, tool use, or anything else "sapience" might evoke as
 * a word. What's asserted is strictly structural and process-based --
 * demonstrated reproductive succession under this world's own real
 * dynamics -- in the same deliberately narrow spirit as every earlier
 * rung's own module comment (multicellular.ts: "the structural
 * precondition for coordination, not coordination itself";
 * sexual-reproduction.ts: "the structural precondition ... not
 * modeling actual recombination"). A sapient, story-telling lineage is
 * the project's eventual goal (biology/index.ts's module comment), not
 * a claim this rung makes about what it has found.
 */

import type { OriginField } from "@core/types";
import { findLucaCandidateNiches } from "./luca";
import { findLecaCandidateNiches, type LecaCandidateNiche } from "./leca";
import { findSexualReproductionCandidates, groupIntoOrganisms } from "./sexual-reproduction";
import { produceOffspring, feedbackOffspring, type AugmentedField } from "./reproduction";

/** See module comment: generous headroom past the point (2-3
 * generations, empirically) where offset-past-winner's outcome is
 * already decided and stays flat. */
export const SAPIENCE_GENERATION_CAP = 10;

export interface SapienceResult {
  readonly reached: boolean;
  readonly finalOrganismCount: number;
  readonly startingOrganismCount: number;
  readonly generationsRun: number;
}

/**
 * Runs this world's own real reproduction machinery forward (the same
 * produceOffspring + feedbackOffspring pair every multi-generation
 * survey this project has run uses) for up to SAPIENCE_GENERATION_CAP
 * generations, re-deriving sexual-reproduction candidates fresh each
 * generation from the field reproduction has actually changed -- not
 * just replaying the original pair. Stops early, same as every survey
 * script, the moment no candidate pair remains (a world can run out of
 * organisms close enough to reproduce before the cap).
 */
export function checkSapience(originField: OriginField): SapienceResult {
  const lucaCandidates = findLucaCandidateNiches(originField);
  const initialLecaCandidates = findLecaCandidateNiches(originField, lucaCandidates);

  let field: AugmentedField = originField;
  let lecaCandidates: readonly LecaCandidateNiche[] = initialLecaCandidates;

  const countOrganisms = (): number =>
    groupIntoOrganisms(field, lecaCandidates).filter((o) => o.memberGlobIds.length >= 2).length;

  const startingOrganismCount = countOrganisms();
  let generationsRun = 0;

  for (; generationsRun < SAPIENCE_GENERATION_CAP; generationsRun++) {
    const candidates = findSexualReproductionCandidates(field, lecaCandidates);
    if (candidates.length === 0) break;
    const offspring = produceOffspring(candidates[0]!, field, lecaCandidates, { placement: "offset-past-winner" });
    const result = feedbackOffspring(field, lecaCandidates, offspring);
    field = result.field;
    lecaCandidates = result.lecaCandidates;
  }

  const finalOrganismCount = countOrganisms();
  return {
    reached: finalOrganismCount > startingOrganismCount,
    finalOrganismCount,
    startingOrganismCount,
    generationsRun,
  };
}
