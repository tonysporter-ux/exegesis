/**
 * PROVENANCE: verbatim-logic port from the same source workspace as
 * `@ecology/driveWeb.ts`/`@ecology/substrate.ts`/`@ecology/geology.ts`/
 * `@ecology/plants.ts`/`@ecology/animals.ts` (see those files' headers) --
 * `functional-web.ts`, `exegesis-unified`, branch `drive-web-w1`, commit
 * `79f35e4`. Fifth and final ecology-layer module of the `drive-web-w1`
 * world-genesis chain being ported per
 * `docs/design/drive-web-world-integration-plan.md` (option C).
 *
 * This file is standalone within the ecology chain: it has no dependency
 * on `drives.ts`/`driveWeb.ts` (confirmed by import list below -- only
 * `@core/rng` and `./substrate`), so no import-path fix was needed here
 * (unlike `plants.ts`/`animals.ts`). Filename renamed `functional-web.ts`
 * -> `functionalWeb.ts` to match this project's camelCase module naming
 * convention (`driveWeb.ts`, `bodyGeometry.ts`, etc.) -- no logic change.
 *
 * Original header follows, unchanged:
 *
 * Compressed Symbolic Functional Ecological Web (drive-web).
 *
 * Implements the 9-section design spec in `docs/labs/ecology-functional-web.md`:
 *   - Fixed 8-symbol alphabet: Π (produce), Γ (consume living), Δ (decompose),
 *     Φ (fix scarce-A), Μ (partner), Ρ (reproduce), Σ (defend), Λ (move).
 *   - 3-bit (0..7) reaction-norm subscripts `s = (base, sens, cue)` supporting
 *     diploid inheritance, dominance, seeded mutation, and environmental expression.
 *   - Six conserved abstract stand-ins mapped 1:1 onto `SubstrateState`:
 *       F = skyLight / storedChemicalEnergy (open input, accounted heat output)
 *       B = co2 + domCarb + biomass C
 *       A = substrate.n + freeAtmosphericN (fixable by Φ)
 *       Bp = substrate.p (non-fixable, weathered from rock)
 *       M = h2oSoil + h2oVapor + biomass-fixed H2O
 *       X = o2 / oRedox coupling
 *   - Compressed per-cell guild buckets sharing the exact `STOICHIOMETRY` ledger
 *     so total matter & energy drift stays < 1e-9.
 *
 * Strictly deterministic: seeded RNG at initialization/mutation only; zero Math.random.
 */

import { createRng, type RngStream } from "@core/rng";
import {
  STOICHIOMETRY,
  isLandCell,
  type ElementalTotals,
  type SubstrateState,
} from "./substrate";

/** Fixed 8-symbol functional alphabet. */
export type FunctionalSymbol = "Π" | "Γ" | "Δ" | "Φ" | "Μ" | "Ρ" | "Σ" | "Λ";

export const FUNCTIONAL_ALPHABET: readonly FunctionalSymbol[] = [
  "Π",
  "Γ",
  "Δ",
  "Φ",
  "Μ",
  "Ρ",
  "Σ",
  "Λ",
];

/** Environmental cues that modulate reaction-norm expression. */
export type CueKind = "light" | "medium" | "scarceA" | "temp" | "crowding" | "damage";

/** Habitat qualifier matching the shared physical substrate rule. */
export type HabitatCode = "w" | "l" | "s" | "a";

/** One reaction-norm allele: base ∈ [0..7], sens ∈ [-3..+3], cue. */
export interface ReactionNormAllele {
  readonly base: number; // 0..7 (3 bits)
  readonly sens: number; // -3..+3
  readonly cue: CueKind;
}

/** Diploid locus for sexual species (or duplicated identical alleles for asexual). */
export interface DiploidLocus {
  readonly alleleA: ReactionNormAllele;
  readonly alleleB: ReactionNormAllele;
  readonly dominantA?: boolean;
}

/** Expresses a diploid reaction-norm locus in a given local cue deviation (ref = 0.5). */
export function expressTrait(
  locus: DiploidLocus,
  localCueNormalized: number,
  refCue = 0.5,
): number {
  const baseEff = locus.dominantA
    ? locus.alleleA.base
    : 0.5 * (locus.alleleA.base + locus.alleleB.base);
  const sensEff = locus.dominantA
    ? locus.alleleA.sens
    : 0.5 * (locus.alleleA.sens + locus.alleleB.sens);
  const raw = baseEff + sensEff * (localCueNormalized - refCue);
  return Math.max(0, Math.min(7, raw));
}

/** Mutates an allele deterministically with probability `rate` by ±1 on base or sens. */
export function mutateAllele(
  allele: ReactionNormAllele,
  rng: RngStream,
  rate = 0.04,
): ReactionNormAllele {
  if (rng.next() >= rate) return allele;
  const shift = rng.next() < 0.5 ? -1 : 1;
  if (rng.next() < 0.7) {
    return { ...allele, base: Math.max(0, Math.min(7, allele.base + shift)) };
  }
  return { ...allele, sens: Math.max(-3, Math.min(3, allele.sens + shift)) };
}

/** Produces a deterministic offspring diploid locus from two parent loci. */
export function inheritDiploidLocus(
  parentA: DiploidLocus,
  parentB: DiploidLocus,
  rng: RngStream,
  mutationRate = 0.04,
): DiploidLocus {
  const pickA = rng.next() < 0.5 ? parentA.alleleA : parentA.alleleB;
  const pickB = rng.next() < 0.5 ? parentB.alleleA : parentB.alleleB;
  return {
    alleleA: mutateAllele(pickA, rng, mutationRate),
    alleleB: mutateAllele(pickB, rng, mutationRate),
    ...(parentA.dominantA !== undefined ? { dominantA: parentA.dominantA } : {}),
  };
}

/** Functional guild IDs simulated as compressed per-cell biomass buckets. */
export type GuildId =
  | "chemo"
  | "photoMat"
  | "nFixer"
  | "decomposer"
  | "phage"
  | "grazer"
  | "detritivore";

export const GUILD_ORDER: readonly GuildId[] = [
  "chemo",
  "photoMat",
  "nFixer",
  "decomposer",
  "phage",
  "grazer",
  "detritivore",
];

export interface FunctionalRoleSpec {
  readonly id: GuildId;
  readonly name: string;
  readonly notation: string;
  readonly symbols: readonly FunctionalSymbol[];
  readonly habitat: HabitatCode;
  /** Default 3-bit efficiency (0..7) and maintenance cost (0..7). */
  readonly eff: number;
  readonly cost: number;
  /** Structural N:C and P:C biomass ratios (strictly conserved on every transfer). */
  readonly nRatio: number;
  readonly pRatio: number;
}

export const FUNCTIONAL_ROLES: Readonly<Record<GuildId, FunctionalRoleSpec>> = {
  chemo: {
    id: "chemo",
    name: "Chemo-producer",
    notation: "Π_{F_chem,w,2,1}·Ρ_{split,6}",
    symbols: ["Π", "Ρ"],
    habitat: "w",
    eff: 2,
    cost: 1,
    nRatio: 0.04,
    pRatio: 0.008,
  },
  photoMat: {
    id: "photoMat",
    name: "Phototroph mat",
    notation: "Π_{F,w,3,1}·Ρ_{split,6}",
    symbols: ["Π", "Ρ"],
    habitat: "w",
    eff: 3,
    cost: 1,
    nRatio: 0.05,
    pRatio: 0.01,
  },
  nFixer: {
    id: "nFixer",
    name: "N-fixer",
    notation: "Π_{F,w,1,1}·Φ_{A,w,3,4}·Ρ_{split,5}",
    symbols: ["Π", "Φ", "Ρ"],
    habitat: "w",
    eff: 3,
    cost: 4,
    nRatio: 0.07,
    pRatio: 0.012,
  },
  decomposer: {
    id: "decomposer",
    name: "Decomposer",
    notation: "Δ_{B,s,4,1}·Ρ_{split,6}",
    symbols: ["Δ", "Ρ"],
    habitat: "s",
    eff: 4,
    cost: 1,
    nRatio: 0.06,
    pRatio: 0.012,
  },
  phage: {
    id: "phage",
    name: "Phage / virus",
    notation: "Γ_{Π∨Δ,w,5,0}·Ρ_{host,7}",
    symbols: ["Γ", "Ρ"],
    habitat: "w",
    eff: 5,
    cost: 0,
    nRatio: 0.06,
    pRatio: 0.015,
  },
  grazer: {
    id: "grazer",
    name: "Microbe grazer",
    notation: "Γ_{Π∨Δ,w,3,2}·Λ_{w,2}·Ρ_{split,4}",
    symbols: ["Γ", "Λ", "Ρ"],
    habitat: "w",
    eff: 3,
    cost: 2,
    nRatio: 0.07,
    pRatio: 0.014,
  },
  detritivore: {
    id: "detritivore",
    name: "Detritivore",
    notation: "Δ_{B,s,3,2}·Λ_{s,1}·Ρ_{egg,4}",
    symbols: ["Δ", "Λ", "Ρ"],
    habitat: "s",
    eff: 3,
    cost: 2,
    nRatio: 0.07,
    pRatio: 0.014,
  },
};

export interface GuildBucket {
  /** Structural C-equivalent biomass (1 C, 1 H2O_fixed, 1 O2_eq, 1 E_eq per unit). */
  readonly c: Float64Array;
  /** Locked nitrogen inside guild biomass (exact conserved transfer). */
  readonly n: Float64Array;
  /** Locked phosphorus inside guild biomass (exact conserved transfer). */
  readonly p: Float64Array;
}

export interface FunctionalWebState {
  readonly size: number;
  readonly width: number;
  readonly height: number;
  readonly guilds: Readonly<Record<GuildId, GuildBucket>>;
  /** Atmospheric/free Scarce-A (N2) pool, strictly conserved with substrate.n + biomass N. */
  freeAtmosphericN: Float64Array;
  /** Optional guild mask to run ablations (disabled guild freezes & stops acting). */
  readonly disabled: Set<GuildId>;
  /** Realized cumulative C flow ledger: key = `${from}->${to}` (for isomorphism checks). */
  readonly flows: Map<string, number>;
  /** Per-cell shade/humus cue modifier left behind by microbes & detritivores. */
  readonly cueHumus: Float64Array;
  initialized: boolean;
  tick: number;
}

function makeBucket(size: number): GuildBucket {
  return {
    c: new Float64Array(size),
    n: new Float64Array(size),
    p: new Float64Array(size),
  };
}

function addFlow(fw: FunctionalWebState, from: string, to: string, amount: number): void {
  if (amount <= 0) return;
  const k = `${from}->${to}`;
  fw.flows.set(k, (fw.flows.get(k) ?? 0) + amount);
}

/** Creates an empty, unseeded functional web attached to `substrate`'s dimensions. */
export function createFunctionalWeb(sub: SubstrateState): FunctionalWebState {
  const { size, config } = sub;
  const guilds = {} as Record<GuildId, GuildBucket>;
  for (const id of GUILD_ORDER) guilds[id] = makeBucket(size);
  return {
    size,
    width: config.width,
    height: config.height,
    guilds,
    freeAtmosphericN: new Float64Array(size),
    disabled: new Set<GuildId>(),
    flows: new Map<string, number>(),
    cueHumus: new Float64Array(size),
    initialized: false,
    tick: 0,
  };
}

/** Returns exact ElementalTotals across all functional-web guilds + freeAtmosphericN. */
export function computeFunctionalWebTotals(fw: FunctionalWebState): ElementalTotals {
  let c = 0;
  let n = 0;
  let p = 0;
  for (let i = 0; i < fw.size; i++) {
    n += fw.freeAtmosphericN[i]!;
  }
  for (const id of GUILD_ORDER) {
    const b = fw.guilds[id];
    for (let i = 0; i < fw.size; i++) {
      c += b.c[i]!;
      n += b.n[i]!;
      p += b.p[i]!;
    }
  }
  return {
    totalC: c * STOICHIOMETRY.C_PER_CARB,
    totalN: n,
    totalP: p,
    totalH2o: c * STOICHIOMETRY.H2O_PER_CARB,
    totalORedox: -c * STOICHIOMETRY.O2_PER_CARB,
    storedChemicalEnergy: c * STOICHIOMETRY.E_PER_CARB,
  };
}

/** Per-guild total C-equivalent biomass across the entire grid. */
export function computeGuildTotals(fw: FunctionalWebState): Record<GuildId, number> {
  const out = {} as Record<GuildId, number>;
  for (const id of GUILD_ORDER) {
    const cArr = fw.guilds[id].c;
    let sum = 0;
    for (let i = 0; i < fw.size; i++) sum += cArr[i]!;
    out[id] = sum;
  }
  return out;
}

/**
 * Seeds the functional web strictly conservatively from existing substrate pools
 * (or optionally adds `freeAtmosphericN` which must then be added to the ledger).
 * Returns the newly added ElementalTotals to adjust `substrate.ledger` if called as colonization.
 */
export function seedFunctionalWeb(
  fw: FunctionalWebState,
  sub: SubstrateState,
  seed: number,
): ElementalTotals {
  if (fw.initialized) {
    return { totalC: 0, totalN: 0, totalP: 0, totalH2o: 0, totalORedox: 0, storedChemicalEnergy: 0 };
  }
  fw.initialized = true;
  const rng = createRng(seed).child("functional-web-seed");

  let addedC = 0;
  let addedN = 0;
  let addedP = 0;

  for (let i = 0; i < fw.size; i++) {
    const isLand = isLandCell(sub, i);
    const atmN = 2.0 + rng.next() * 0.4;
    fw.freeAtmosphericN[i] = atmN;
    addedN += atmN;

    const place = (id: GuildId, amount: number) => {
      const spec = FUNCTIONAL_ROLES[id];
      const b = fw.guilds[id];
      b.c[i] = b.c[i]! + amount;
      const dn = amount * spec.nRatio;
      const dp = amount * spec.pRatio;
      b.n[i] = b.n[i]! + dn;
      b.p[i] = b.p[i]! + dp;
      addedC += amount;
      addedN += dn;
      addedP += dp;
    };

    // Aquatic guilds thrive in water & wet margins; soil guilds thrive on land.
    if (!isLand || sub.h2oSoil[i]! > 7.5) {
      place("chemo", 0.08 + rng.next() * 0.04);
      place("photoMat", 0.14 + rng.next() * 0.06);
      place("nFixer", 0.08 + rng.next() * 0.03);
      place("phage", 0.025 + rng.next() * 0.015);
      place("grazer", 0.05 + rng.next() * 0.025);
    }
    if (isLand) {
      place("decomposer", 0.1 + rng.next() * 0.04);
      place("detritivore", 0.045 + rng.next() * 0.02);
      // Damp land can also support microbial crusts & soil phages
      if (sub.h2oSoil[i]! > 4.0) {
        place("photoMat", 0.04 + rng.next() * 0.02);
        place("nFixer", 0.03 + rng.next() * 0.015);
        place("phage", 0.01 + rng.next() * 0.005);
      }
    }
  }

  return {
    totalC: addedC * STOICHIOMETRY.C_PER_CARB,
    totalN: addedN,
    totalP: addedP,
    totalH2o: addedC * STOICHIOMETRY.H2O_PER_CARB,
    totalORedox: -addedC * STOICHIOMETRY.O2_PER_CARB,
    storedChemicalEnergy: addedC * STOICHIOMETRY.E_PER_CARB,
  };
}

/**
 * Conserved growth from substrate inorganic pools (Π):
 * CO2 + H2O + N + P + F -> biomass(c,n,p) + O2
 */
function growProducer(
  fw: FunctionalWebState,
  sub: SubstrateState,
  i: number,
  id: GuildId,
  wantC: number,
  solarInput: boolean,
): number {
  if (wantC <= 0) return 0;
  const spec = FUNCTIONAL_ROLES[id];
  const b = fw.guilds[id];
  const maxByCo2 = sub.co2[i]!;
  const maxByH2o = sub.h2oSoil[i]! * 0.5;
  const maxByN = spec.nRatio > 0 ? sub.n[i]! / spec.nRatio : Infinity;
  const maxByP = spec.pRatio > 0 ? sub.p[i]! / spec.pRatio : Infinity;
  const c = Math.max(0, Math.min(wantC, maxByCo2, maxByH2o, maxByN, maxByP));
  if (c <= 0) return 0;

  const dn = c * spec.nRatio;
  const dp = c * spec.pRatio;
  sub.co2[i] = sub.co2[i]! - c;
  sub.h2oSoil[i] = sub.h2oSoil[i]! - c;
  sub.n[i] = sub.n[i]! - dn;
  sub.p[i] = sub.p[i]! - dp;
  sub.o2[i] = sub.o2[i]! + c;
  b.c[i] = b.c[i]! + c;
  b.n[i] = b.n[i]! + dn;
  b.p[i] = b.p[i]! + dp;
  if (solarInput) {
    sub.ledger.cumulativeSolarFixed += c * STOICHIOMETRY.E_PER_CARB;
  } else {
    // Chemoautotrophy also records external vent flux into the energy ledger.
    sub.ledger.cumulativeSolarFixed += c * STOICHIOMETRY.E_PER_CARB;
  }
  addFlow(fw, "F", id, c);
  return c;
}

/**
 * Conserved respiration/maintenance: biomass C -> CO2 + H2O + Heat; locked N/P -> soil.
 */
function respireGuild(
  fw: FunctionalWebState,
  sub: SubstrateState,
  i: number,
  id: GuildId,
  wantC: number,
): number {
  const b = fw.guilds[id];
  const curC = b.c[i]!;
  if (curC <= 1e-12 || wantC <= 0) return 0;
  const c = Math.min(wantC, curC, sub.o2[i]!);
  if (c <= 0) return 0;
  const frac = c / curC;
  const dn = b.n[i]! * frac;
  const dp = b.p[i]! * frac;

  b.c[i] = curC - c;
  b.n[i] = b.n[i]! - dn;
  b.p[i] = b.p[i]! - dp;
  sub.o2[i] = sub.o2[i]! - c;
  sub.co2[i] = sub.co2[i]! + c;
  sub.h2oSoil[i] = sub.h2oSoil[i]! + c;
  sub.n[i] = sub.n[i]! + dn;
  sub.p[i] = sub.p[i]! + dp;
  sub.ledger.cumulativeHeatDissipated += c * STOICHIOMETRY.E_PER_CARB;
  addFlow(fw, id, "X", c);
  return c;
}

/**
 * Conserved mortality: biomass C -> DOM_carb; locked N/P -> soil N/P.
 * (Exact elemental conservation: DOM_carb carries 1 C, 1 H2O_fixed, 1 O2_eq, 1 E_eq.)
 */
function killToDetritus(
  fw: FunctionalWebState,
  sub: SubstrateState,
  i: number,
  id: GuildId,
  wantC: number,
): number {
  const b = fw.guilds[id];
  const curC = b.c[i]!;
  if (curC <= 1e-12 || wantC <= 0) return 0;
  const c = Math.min(wantC, curC);
  const frac = c / curC;
  const dn = b.n[i]! * frac;
  const dp = b.p[i]! * frac;

  b.c[i] = curC - c;
  b.n[i] = b.n[i]! - dn;
  b.p[i] = b.p[i]! - dp;
  sub.domCarb[i] = sub.domCarb[i]! + c;
  sub.n[i] = sub.n[i]! + dn;
  sub.p[i] = sub.p[i]! + dp;
  addFlow(fw, id, "detritus", c);
  return c;
}

/**
 * Conserved trophic transfer Γ: predator consumes prey; `assimEff` assimilated into
 * predator biomass, remainder returned to DOM_carb & soil N/P (exact accounting).
 */
function consumeGuild(
  fw: FunctionalWebState,
  sub: SubstrateState,
  i: number,
  preyId: GuildId,
  predId: GuildId,
  wantC: number,
  assimEff: number,
): number {
  const prey = fw.guilds[preyId];
  const pred = fw.guilds[predId];
  const preyC = prey.c[i]!;
  if (preyC <= 1e-12 || wantC <= 0) return 0;
  const takenC = Math.min(wantC, preyC);
  const frac = takenC / preyC;
  const takenN = prey.n[i]! * frac;
  const takenP = prey.p[i]! * frac;

  prey.c[i] = preyC - takenC;
  prey.n[i] = prey.n[i]! - takenN;
  prey.p[i] = prey.p[i]! - takenP;

  const gainC = takenC * assimEff;
  const wasteC = takenC - gainC;
  const predSpec = FUNCTIONAL_ROLES[predId];
  const keepN = Math.min(takenN, gainC * predSpec.nRatio);
  const keepP = Math.min(takenP, gainC * predSpec.pRatio);

  pred.c[i] = pred.c[i]! + gainC;
  pred.n[i] = pred.n[i]! + keepN;
  pred.p[i] = pred.p[i]! + keepP;

  sub.domCarb[i] = sub.domCarb[i]! + wasteC;
  sub.n[i] = sub.n[i]! + (takenN - keepN);
  sub.p[i] = sub.p[i]! + (takenP - keepP);

  addFlow(fw, preyId, predId, takenC);
  return takenC;
}

/**
 * Perturbs a guild's biomass by `factor` (e.g. 1.2 = +20%, 0.8 = -20%) while keeping
 * total matter strictly conserved by drawing from / returning to `domCarb` & soil `n`/`p`.
 */
export function nudgeGuildBiomass(
  fw: FunctionalWebState,
  sub: SubstrateState,
  guildId: GuildId,
  factor: number,
): void {
  const b = fw.guilds[guildId];
  const spec = FUNCTIONAL_ROLES[guildId];
  for (let i = 0; i < fw.size; i++) {
    const cur = b.c[i]!;
    if (factor < 1) {
      killToDetritus(fw, sub, i, guildId, cur * (1 - factor));
    } else if (factor > 1) {
      const want = cur * (factor - 1);
      const c = Math.min(want, sub.domCarb[i]!, sub.n[i]! / spec.nRatio, sub.p[i]! / spec.pRatio);
      if (c > 0) {
        const dn = c * spec.nRatio;
        const dp = c * spec.pRatio;
        sub.domCarb[i] = sub.domCarb[i]! - c;
        sub.n[i] = sub.n[i]! - dn;
        sub.p[i] = sub.p[i]! - dp;
        b.c[i] = cur + c;
        b.n[i] = b.n[i]! + dn;
        b.p[i] = b.p[i]! + dp;
      }
    }
  }
}

/** Fallback conversion from legacy 240-tick orbit to real 365-day year [T]. */
const LEGACY_DAYS_PER_TICK = 365 / 240;

/**
 * Advances the compressed functional web by `dtDays` (supports fractional steps such as 0.5 / 0.25 d).
 * All rates are expressed per day (legacy tick rates divided by 1.5208 d/tick [T]) and integrated
 * with `1 - exp(-r * dt)` for proportional loss/turnover or `r * dt` for biomass-specific growth.
 */
export function stepFunctionalWeb(fw: FunctionalWebState, sub: SubstrateState, dtDays = 1): void {
  if (!fw.initialized || dtDays <= 0) return;
  const steps = Math.max(1, Math.ceil(dtDays));
  const subDt = dtDays / steps;
  for (let s = 0; s < steps; s++) {
    stepFunctionalWebSubStep(fw, sub, subDt);
  }
}

function stepFunctionalWebSubStep(fw: FunctionalWebState, sub: SubstrateState, dt: number): void {
  if (!fw.initialized || dt <= 0) return;
  fw.tick += dt;
  const dis = fw.disabled;
  const tempArr = sub.temperatureC;
  const k = 1 / LEGACY_DAYS_PER_TICK; // [T] per-day fallback conversion factor
  const expFrac = (rPerDay: number): number => 1 - Math.exp(-Math.max(0, rPerDay) * dt);

  for (let i = 0; i < fw.size; i++) {
    const isLand = isLandCell(sub, i);
    const sky = sub.skyLight[i]!;
    const temp = tempArr[i]!;
    const warm = Math.max(0.15, Math.min(1.4, (temp + 12) / 28));
    const moist = Math.max(0.1, Math.min(1.2, sub.h2oSoil[i]! / 7.0));

    // 1. Π: Chemo-producers (water/wet vents, light-independent)
    if (!dis.has("chemo") && (!isLand || sub.h2oSoil[i]! > 7.5)) {
      const cur = fw.guilds.chemo.c[i]!;
      const carry = Math.max(0, 0.28 - cur) / 0.28;
      growProducer(fw, sub, i, "chemo", cur * (0.09 * k) * warm * carry * dt, false);
      respireGuild(fw, sub, i, "chemo", cur * expFrac(0.025 * k * warm));
    }

    // 2. Π: Phototroph mats (light-driven, aquatic + damp land)
    if (!dis.has("photoMat")) {
      const cur = fw.guilds.photoMat.c[i]!;
      const carry = Math.max(0, (isLand ? 0.22 : 0.45) - cur) / 0.45;
      growProducer(fw, sub, i, "photoMat", cur * (0.14 * k) * sky * moist * warm * carry * dt, true);
      respireGuild(fw, sub, i, "photoMat", cur * expFrac(0.02 * k * warm));
    }

    // 3. Π + Φ: Nitrogen-fixing cyanobacteria (converts freeAtmosphericN -> soil N at F cost!)
    if (!dis.has("nFixer")) {
      const cur = fw.guilds.nFixer.c[i]!;
      const carry = Math.max(0, 0.26 - cur) / 0.26;
      growProducer(fw, sub, i, "nFixer", cur * (0.1 * k) * sky * moist * warm * carry * dt, true);
      // Φ: fix N from freeAtmosphericN into substrate.n when soil N is limiting
      if (sub.n[i]! < 2.2 && fw.freeAtmosphericN[i]! > 0 && cur > 0.005) {
        const fix = Math.min(fw.freeAtmosphericN[i]!, cur * (0.06 * k) * sky * moist * dt);
        fw.freeAtmosphericN[i] = fw.freeAtmosphericN[i]! - fix;
        sub.n[i] = sub.n[i]! + fix;
        addFlow(fw, "atmN", "soilN", fix);
      }
      respireGuild(fw, sub, i, "nFixer", cur * expFrac(0.028 * k * warm));
    }

    // 4. Δ: Decomposers mineralize DOM_carb -> CO2, H2O, Heat and build biomass
    if (!dis.has("decomposer")) {
      const cur = fw.guilds.decomposer.c[i]!;
      const dom = sub.domCarb[i]!;
      const eat = Math.min(
        dom,
        cur * (0.24 * k) * moist * warm * dt + dom * expFrac(0.015 * k * moist * warm),
        sub.o2[i]! * 0.5,
      );
      if (eat > 0) {
        // 30% assimilated into decomposer C (up to carrying cap), 70% respired to CO2/H2O/Heat
        const room = Math.max(0, 0.35 - cur);
        const assim = Math.min(eat * 0.3, room);
        const resp = eat - assim;
        sub.domCarb[i] = dom - eat;
        sub.co2[i] = sub.co2[i]! + resp;
        sub.h2oSoil[i] = sub.h2oSoil[i]! + resp;
        sub.o2[i] = sub.o2[i]! - resp;
        fw.guilds.decomposer.c[i] = cur + assim;
        sub.ledger.cumulativeHeatDissipated += resp * STOICHIOMETRY.E_PER_CARB;
        addFlow(fw, "detritus", "decomposer", eat);
        // Leave behind humus cue for plants
        fw.cueHumus[i] = Math.min(1, fw.cueHumus[i]! * Math.exp(Math.log(0.96) * k * dt) + assim * 0.5);
      }
      // Gentle denitrification loop keeps freeAtmosphericN cycling long-term
      if (sub.n[i]! > 2.6) {
        const denit = Math.min(sub.n[i]! - 2.6, 0.004 * k * cur * dt);
        sub.n[i] = sub.n[i]! - denit;
        fw.freeAtmosphericN[i] = fw.freeAtmosphericN[i]! + denit;
      }
      respireGuild(fw, sub, i, "decomposer", fw.guilds.decomposer.c[i]! * expFrac(0.02 * k * warm));
    }

    // 5. Γ: Phages/viruses (Kill-the-Winner density-dependent lysis of crowded microbes)
    if (!dis.has("phage")) {
      const pCur = fw.guilds.phage.c[i]!;
      const targets: readonly GuildId[] = ["photoMat", "nFixer", "decomposer"];
      for (const t of targets) {
        if (dis.has(t)) continue;
        const hCur = fw.guilds[t].c[i]!;
        if (hCur > 0.05) {
          const lyse = Math.min(hCur - 0.02, pCur * hCur * (0.36 * k) * dt);
          if (lyse > 0) consumeGuild(fw, sub, i, t, "phage", lyse, 0.34);
        }
      }
      // Phage decay back to detritus when hosts are sparse
      killToDetritus(fw, sub, i, "phage", fw.guilds.phage.c[i]! * expFrac(0.015 * k));
    }

    // 6. Γ: Microbe grazers (eat photoMat, chemo, decomposer)
    if (!dis.has("grazer")) {
      const gCur = fw.guilds.grazer.c[i]!;
      for (const t of ["photoMat", "chemo", "decomposer"] as const) {
        if (dis.has(t)) continue;
        const hCur = fw.guilds[t].c[i]!;
        if (hCur > 0.03) {
          consumeGuild(fw, sub, i, t, "grazer", Math.min(hCur - 0.015, gCur * hCur * (0.3 * k) * dt), 0.25);
        }
      }
      respireGuild(fw, sub, i, "grazer", fw.guilds.grazer.c[i]! * expFrac(0.028 * k * warm));
    }

    // 7. Δ: Detritivores (land/soil invertebrates fragmenting DOM & feeding soil loop)
    if (!dis.has("detritivore") && isLand) {
      const dCur = fw.guilds.detritivore.c[i]!;
      const dom = sub.domCarb[i]!;
      if (dom > 0.02) {
        const eat = Math.min(dom, dCur * (0.14 * k) * moist * warm * dt, Math.max(0, 0.22 - dCur) + 0.02);
        if (eat > 0) {
          const assim = Math.min(eat * 0.25, Math.max(0, 0.22 - dCur));
          const resp = eat - assim;
          sub.domCarb[i] = dom - eat;
          sub.co2[i] = sub.co2[i]! + resp;
          sub.h2oSoil[i] = sub.h2oSoil[i]! + resp;
          sub.o2[i] = sub.o2[i]! - resp;
          fw.guilds.detritivore.c[i] = dCur + assim;
          sub.ledger.cumulativeHeatDissipated += resp * STOICHIOMETRY.E_PER_CARB;
          addFlow(fw, "detritus", "detritivore", eat);
        }
      }
      respireGuild(fw, sub, i, "detritivore", fw.guilds.detritivore.c[i]! * expFrac(0.022 * k * warm));
    } else if (!dis.has("detritivore") && !isLand && fw.guilds.detritivore.c[i]! > 1e-12) {
      // Terrestrial detritivores cannot survive prolonged inundation; return biomass to detritus instead of freezing.
      killToDetritus(fw, sub, i, "detritivore", fw.guilds.detritivore.c[i]! * expFrac(0.15 * k));
    }
  }
}

/**
 * NEW (not part of the drive-web-w1 port above): which real, already-
 * simulated producer guild (chemo-producer, phototroph mat, or N-fixer --
 * the guilds that actually fix carbon, as opposed to consumers/
 * decomposers) dominates a cell's real biomass right now, and how much
 * total producer biomass is there. Built to let visible, game-facing
 * organisms (`PlantEntity` in `plants.ts`) be placed and scaled from this
 * real, chemistry-gated simulation state instead of a separately invented
 * habitability heuristic -- see `genesis.ts`'s `colonizeMicrobialMats`/
 * `colonizePioneerFlora` for the call sites and
 * `docs/ARCHITECTURE.md` for the full rationale. Returns `null` only when
 * every producer guild's biomass is exactly zero at this cell (nothing to
 * report, not even a trace amount) -- never fabricates a guild.
 */
export const PRODUCER_GUILDS: readonly GuildId[] = ["chemo", "photoMat", "nFixer"];

export interface DominantProducer {
  readonly guild: GuildId;
  /** Summed real biomass (C-equivalent units) across all producer guilds at this cell. */
  readonly totalBiomass: number;
}

export function dominantProducerGuild(fw: FunctionalWebState, cellIdx: number): DominantProducer | null {
  let best: GuildId | null = null;
  let bestC = 0;
  let total = 0;
  for (const g of PRODUCER_GUILDS) {
    const c = fw.guilds[g].c[cellIdx]!;
    total += c;
    if (c > bestC) {
      bestC = c;
      best = g;
    }
  }
  if (best === null || total <= 0) return null;
  return { guild: best, totalBiomass: total };
}
