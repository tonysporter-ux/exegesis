import { describe, expect, it } from "vitest";
import type { LecaCandidateNiche } from "./leca";
import type { Population, TrackedOrganism } from "./metabolism";
import { EMPTY_SPECIATION_STATE, SPECIATION_CONFIRMATION_STEPS, stepSpeciation } from "./speciation";

function organism(id: number, memberGlobIds: number[], overrides: Partial<TrackedOrganism> = {}): TrackedOrganism {
  return {
    id,
    memberGlobIds,
    x: 0,
    y: 0,
    totalSize: 4,
    energy: 4,
    energyCapacity: 8,
    age: 10,
    alive: true,
    generation: 0,
    ...overrides,
  };
}

function leca(globId: number, coreSystem: "A" | "B"): LecaCandidateNiche {
  return { globId, coreSystem, shellSystem: coreSystem === "A" ? "B" : "A" };
}

describe("stepSpeciation: real ancestry requirement", () => {
  it("does not flag two unrelated roots with different systems -- no shared ancestor", () => {
    const population: Population = {
      organisms: [organism(1, [1]), organism(2, [2])],
      nextId: 3,
    };
    const lecaCandidates = [leca(1, "A"), leca(2, "B")];

    const result = stepSpeciation(population, lecaCandidates, EMPTY_SPECIATION_STATE, 1000);

    expect(result.candidates).toHaveLength(0);
    expect(result.confirmed).toHaveLength(0);
  });

  it("flags two siblings (same two parents) with different measured systems as a candidate", () => {
    const population: Population = {
      organisms: [
        organism(1, [], { alive: false }), // parent A (died, still a real node)
        organism(2, [], { alive: false }), // parent B (died, still a real node)
        organism(3, [10], { parentIds: [1, 2], generation: 1 }),
        organism(4, [11], { parentIds: [1, 2], generation: 1 }),
      ],
      nextId: 5,
    };
    const lecaCandidates = [leca(10, "A"), leca(11, "B")];

    const result = stepSpeciation(population, lecaCandidates, EMPTY_SPECIATION_STATE, 1000);

    expect(result.candidates).toHaveLength(1);
    // Most recent shared ancestor among {1, 2} -- the higher id, since
    // ids are assigned in strictly increasing creation order.
    expect(result.candidates[0]!.mrcaId).toBe(2);
  });

  it("recognizes a parent as its own children's MRCA (direct ancestor pair)", () => {
    const population: Population = {
      organisms: [
        organism(1, [10]), // the parent, still alive, still measurable
        organism(2, [11], { parentIds: [1, 99], generation: 1 }),
      ],
      nextId: 3,
    };
    const lecaCandidates = [leca(10, "A"), leca(11, "B")];

    const result = stepSpeciation(population, lecaCandidates, EMPTY_SPECIATION_STATE, 1000);

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]!.mrcaId).toBe(1);
  });

  it("excludes an organism with no LECA-bearing member niche this window", () => {
    const population: Population = {
      organisms: [
        organism(1, [], { alive: false }),
        organism(2, [], { alive: false }),
        organism(3, [10], { parentIds: [1, 2], generation: 1 }),
        organism(4, [999], { parentIds: [1, 2], generation: 1 }), // no LECA data for glob 999
      ],
      nextId: 5,
    };
    const lecaCandidates = [leca(10, "A")];

    const result = stepSpeciation(population, lecaCandidates, EMPTY_SPECIATION_STATE, 1000);

    expect(result.candidates).toHaveLength(0);
  });
});

describe("stepSpeciation: sustained divergence required before confirmation", () => {
  function divergedSiblingPopulation(): Population {
    return {
      organisms: [
        organism(1, [], { alive: false }),
        organism(2, [], { alive: false }),
        organism(3, [10], { parentIds: [1, 2], generation: 1 }),
        organism(4, [11], { parentIds: [1, 2], generation: 1 }),
      ],
      nextId: 5,
    };
  }

  it("a single window's divergence is only a candidate, not yet confirmed", () => {
    const lecaCandidates = [leca(10, "A"), leca(11, "B")];
    const result = stepSpeciation(divergedSiblingPopulation(), lecaCandidates, EMPTY_SPECIATION_STATE, 1000);

    expect(result.confirmed).toHaveLength(0);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]!.consecutiveTicks).toBe(1);
  });

  it("confirms after SPECIATION_CONFIRMATION_STEPS consecutive diverging windows", () => {
    const lecaCandidates = [leca(10, "A"), leca(11, "B")];
    let state = EMPTY_SPECIATION_STATE;
    let tick = 1000;
    for (let i = 0; i < SPECIATION_CONFIRMATION_STEPS; i++) {
      state = stepSpeciation(divergedSiblingPopulation(), lecaCandidates, state, tick);
      tick += 1;
    }

    expect(state.confirmed).toHaveLength(1);
    expect(state.confirmed[0]!.organismAId).toBe(3);
    expect(state.confirmed[0]!.organismBId).toBe(4);
    expect(state.candidates).toHaveLength(0); // confirmed, not left as a lingering candidate
  });

  it("an interruption (systems re-converging) resets the streak instead of carrying it through", () => {
    const divergedLeca = [leca(10, "A"), leca(11, "B")];
    const convergedLeca = [leca(10, "A"), leca(11, "A")];
    let state = EMPTY_SPECIATION_STATE;

    // Build up most of the way to confirmation.
    for (let i = 0; i < SPECIATION_CONFIRMATION_STEPS - 1; i++) {
      state = stepSpeciation(divergedSiblingPopulation(), divergedLeca, state, 1000 + i);
    }
    expect(state.candidates[0]!.consecutiveTicks).toBe(SPECIATION_CONFIRMATION_STEPS - 1);

    // One interrupting window where they agree -- the candidate must
    // disappear entirely, not merely pause.
    state = stepSpeciation(divergedSiblingPopulation(), convergedLeca, state, 2000);
    expect(state.candidates).toHaveLength(0);
    expect(state.confirmed).toHaveLength(0);

    // Diverging again afterward starts a fresh streak at 1, not
    // picking up where the interrupted one left off.
    state = stepSpeciation(divergedSiblingPopulation(), divergedLeca, state, 2001);
    expect(state.candidates).toHaveLength(1);
    expect(state.candidates[0]!.consecutiveTicks).toBe(1);
  });
});

describe("stepSpeciation: real compatibilityAllele/lightMetabolism surfaced as context, never as a trigger", () => {
  it("carries each organism's real persisted compatibilityAllele + lightMetabolism onto the candidate", () => {
    const population: Population = {
      organisms: [
        organism(1, [], { alive: false }),
        organism(2, [], { alive: false }),
        organism(3, [10], { parentIds: [1, 2], generation: 1, compatibilityAllele: 2, lightMetabolism: 0.7 }),
        organism(4, [11], { parentIds: [1, 2], generation: 1, compatibilityAllele: 3, lightMetabolism: 0.1 }),
      ],
      nextId: 5,
    };
    const lecaCandidates = [leca(10, "A"), leca(11, "B")];

    const result = stepSpeciation(population, lecaCandidates, EMPTY_SPECIATION_STATE, 1000);

    expect(result.candidates).toHaveLength(1);
    const candidate = result.candidates[0]!;
    expect(candidate.compatibilityAlleleA).toBe(2);
    expect(candidate.compatibilityAlleleB).toBe(3);
    expect(candidate.lightMetabolismA).toBe(0.7);
    expect(candidate.lightMetabolismB).toBe(0.1);
  });

  it("an allele mismatch ALONE, with no coreSystem divergence, never triggers a candidate", () => {
    const population: Population = {
      organisms: [
        organism(1, [], { alive: false }),
        organism(2, [], { alive: false }),
        // Same measured coreSystem ("A") for both -- only their
        // compatibilityAllele differs, the routine ordinary-sibling
        // case this module's header comment explicitly excludes.
        organism(3, [10], { parentIds: [1, 2], generation: 1, compatibilityAllele: 0 }),
        organism(4, [11], { parentIds: [1, 2], generation: 1, compatibilityAllele: 3 }),
      ],
      nextId: 5,
    };
    const lecaCandidates = [leca(10, "A"), leca(11, "A")];

    const result = stepSpeciation(population, lecaCandidates, EMPTY_SPECIATION_STATE, 1000);

    expect(result.candidates).toHaveLength(0);
    expect(result.confirmed).toHaveLength(0);
  });

  it("leaves genetic context fields undefined when an organism hasn't been assigned one yet", () => {
    const population: Population = {
      organisms: [
        organism(1, [], { alive: false }),
        organism(2, [], { alive: false }),
        organism(3, [10], { parentIds: [1, 2], generation: 1 }), // no compatibilityAllele/lightMetabolism
        organism(4, [11], { parentIds: [1, 2], generation: 1 }),
      ],
      nextId: 5,
    };
    const lecaCandidates = [leca(10, "A"), leca(11, "B")];

    const result = stepSpeciation(population, lecaCandidates, EMPTY_SPECIATION_STATE, 1000);

    expect(result.candidates).toHaveLength(1);
    const candidate = result.candidates[0]!;
    expect(candidate.compatibilityAlleleA).toBeUndefined();
    expect(candidate.compatibilityAlleleB).toBeUndefined();
    expect(candidate.lightMetabolismA).toBeUndefined();
    expect(candidate.lightMetabolismB).toBeUndefined();
  });
});
