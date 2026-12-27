/**
 * PROVENANCE: verbatim port of `eco-functional-web.test.ts` from the same
 * source workspace as `functionalWeb.ts` (see its header) --
 * `exegesis-unified`, branch `drive-web-w1`, commit `79f35e4`.
 *
 * Only change from source: imports from "./index" (this project's ecology
 * barrel, added in the same increment) instead of the source's "./index".
 */

import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import {
  auditSubstrateConservation,
  computeFunctionalWebTotals,
  computeGuildTotals,
  createFunctionalWeb,
  createSubstrate,
  expressTrait,
  FUNCTIONAL_ALPHABET,
  GUILD_ORDER,
  inheritDiploidLocus,
  nudgeGuildBiomass,
  seedFunctionalWeb,
  stepFunctionalWeb,
  stepSubstrateAbiotic,
  type DiploidLocus,
} from "./index";

function addLedger(sub: ReturnType<typeof createSubstrate>, d: ReturnType<typeof computeFunctionalWebTotals>) {
  const l = sub.ledger as {
    initialC: number;
    initialN: number;
    initialP: number;
    initialH2o: number;
    initialORedox: number;
    initialEnergy: number;
  };
  l.initialC += d.totalC;
  l.initialN += d.totalN;
  l.initialP += d.totalP;
  l.initialH2o += d.totalH2o;
  l.initialORedox += d.totalORedox;
  l.initialEnergy += d.storedChemicalEnergy;
}

describe("Functional Ecological Web (symbolic compressed core)", () => {
  it("locks the 8-symbol alphabet and expresses diploid reaction norms differently by genotype and cue", () => {
    expect(FUNCTIONAL_ALPHABET).toEqual(["Π", "Γ", "Δ", "Φ", "Μ", "Ρ", "Σ", "Λ"]);

    const daylily1: DiploidLocus = {
      alleleA: { base: 4, sens: 2, cue: "light" },
      alleleB: { base: 4, sens: 2, cue: "light" },
    };
    const daylily2: DiploidLocus = {
      alleleA: { base: 3, sens: 1, cue: "light" },
      alleleB: { base: 5, sens: 1, cue: "light" },
    };

    // High light boosts daylily1 more than daylily2; shade drops it lower.
    expect(expressTrait(daylily1, 1.0)).toBeGreaterThan(expressTrait(daylily2, 1.0));
    expect(expressTrait(daylily1, 0.0)).toBeLessThan(expressTrait(daylily2, 0.0));

    // Deterministic diploid inheritance stays within valid 3-bit / [-3..3] bounds.
    const rng = createRng(99).child("daylily-cross");
    const child = inheritDiploidLocus(daylily1, daylily2, rng, 0.2);
    expect(child.alleleA.base).toBeGreaterThanOrEqual(0);
    expect(child.alleleA.base).toBeLessThanOrEqual(7);
    expect(child.alleleB.sens).toBeGreaterThanOrEqual(-3);
    expect(child.alleleB.sens).toBeLessThanOrEqual(3);
  });

  it("sustains all 7 functional guilds for 200 ticks with < 1e-9 conservation drift and active flows", () => {
    const sub = createSubstrate({ width: 12, height: 12, seed: 707 });
    const fw = createFunctionalWeb(sub);
    addLedger(sub, seedFunctionalWeb(fw, sub, 707));

    for (let t = 0; t < 200; t++) {
      stepSubstrateAbiotic(sub);
      stepFunctionalWeb(fw, sub);
    }

    const audit = auditSubstrateConservation(sub, computeFunctionalWebTotals(fw), 1e-9);
    expect(audit.passed).toBe(true);

    const totals = computeGuildTotals(fw);
    for (const id of GUILD_ORDER) {
      expect(totals[id], `guild ${id} should persist`).toBeGreaterThan(0.01);
    }
    expect(fw.flows.get("F->photoMat") ?? 0).toBeGreaterThan(0);
    expect(fw.flows.get("detritus->decomposer") ?? 0).toBeGreaterThan(0);
    expect(fw.flows.get("atmN->soilN") ?? 0).toBeGreaterThanOrEqual(0);
  });

  it("ablation: disabling decomposers leaves more detritus (domCarb) than a healthy web", () => {
    const run = (disableDecomp: boolean) => {
      const sub = createSubstrate({ width: 10, height: 10, seed: 303, decompositionRate: 0 });
      const fw = createFunctionalWeb(sub);
      addLedger(sub, seedFunctionalWeb(fw, sub, 303));
      if (disableDecomp) fw.disabled.add("decomposer");
      for (let t = 0; t < 120; t++) {
        stepSubstrateAbiotic(sub);
        stepFunctionalWeb(fw, sub);
      }
      let dom = 0;
      for (let i = 0; i < sub.size; i++) dom += sub.domCarb[i]!;
      return dom;
    };

    expect(run(true)).toBeGreaterThan(run(false));
  });

  it("conserves all elemental pools < 1e-9 under ±20% guild nudges", () => {
    const sub = createSubstrate({ width: 10, height: 10, seed: 515 });
    const fw = createFunctionalWeb(sub);
    addLedger(sub, seedFunctionalWeb(fw, sub, 515));

    nudgeGuildBiomass(fw, sub, "photoMat", 0.8);
    nudgeGuildBiomass(fw, sub, "decomposer", 1.2);
    const audit = auditSubstrateConservation(sub, computeFunctionalWebTotals(fw), 1e-9);
    expect(audit.passed).toBe(true);
  });
});
