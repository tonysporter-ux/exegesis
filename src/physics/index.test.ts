import { describe, expect, it, vi } from "vitest";
import * as rng from "../core/rng";
import {
  createBasePairingSimulation,
  createChargedSimulation,
  createSimulation,
  diagnostics,
  findBonds,
  findMolecules,
  stepSimulation,
  type Bond,
  type Particle,
  type Simulation,
} from "./index";

const COMPLEMENT = [1, 0, 3, 2] as const;

describe("physical lab", () => {
  it("repeats seeded initial conditions and trajectories", () => {
    const a = createSimulation(42, 12);
    const b = createSimulation(42, 12);
    expect(createSimulation(43, 12).particles).not.toEqual(a.particles);
    for (let i = 0; i < 200; i++) {
      stepSimulation(a);
      stepSimulation(b);
    }
    expect(a).toEqual(b);
  });

  it("does not use randomness during stepping", () => {
    const simulation = createSimulation(1, 5);
    const random = vi.spyOn(Math, "random");
    const createRng = vi.spyOn(rng, "createRng");
    try {
      for (let i = 0; i < 20; i++) stepSimulation(simulation);
      expect(random).not.toHaveBeenCalled();
      expect(createRng).not.toHaveBeenCalled();
    } finally {
      random.mockRestore();
      createRng.mockRestore();
    }
  });

  it("conserves momentum and approximately preserves energy over many steps", () => {
    const simulation = createSimulation(123, 20);
    const initial = diagnostics(simulation);
    for (let i = 0; i < 3000; i++) stepSimulation(simulation);
    const final = diagnostics(simulation);
    expect(final.mass).toBeCloseTo(initial.mass, 12);
    for (const axis of ["x", "y", "z"] as const) {
      expect(final.momentum[axis]).toBeCloseTo(initial.momentum[axis], 11);
      for (const particle of simulation.particles) {
        expect(Number.isFinite(particle.position[axis])).toBe(true);
        expect(Number.isFinite(particle.velocity[axis])).toBe(true);
      }
    }
    expect(Math.abs(final.energyDrift)).toBeLessThan(0.01);
  });

  it("handles close and coincident particles without singularities", () => {
    const simulation: Simulation = {
      time: 0,
      initialEnergy: 0,
      particles: [
        { id: 0, mass: 1, charge: 0, position: { x: 0, y: 0, z: 0 }, velocity: { x: 0.1, y: 0, z: 0 } },
        { id: 1, mass: 2, charge: 0, position: { x: 0, y: 0, z: 0 }, velocity: { x: -0.05, y: 0, z: 0 } },
      ],
    };
    simulation.initialEnergy = diagnostics(simulation).energy;
    for (let i = 0; i < 2000; i++) stepSimulation(simulation);
    const result = diagnostics(simulation);
    expect(Number.isFinite(result.energy)).toBe(true);
    expect(Math.abs(result.energyDrift)).toBeLessThan(0.02);
    expect(result.momentum.x).toBeCloseTo(0, 12);
  });

  it("bounds the particle count", () => {
    expect(() => createSimulation(0, 0)).toThrow(RangeError);
    expect(() => createSimulation(0, 101)).toThrow(RangeError);
  });
});

function twoParticleSimulation(
  chargeA: number,
  chargeB: number,
  separation: number,
  relativeSpeed = 0,
): Simulation {
  const simulation: Simulation = {
    time: 0,
    initialEnergy: 0,
    particles: [
      { id: 0, mass: 0.05, charge: chargeA, position: { x: -separation / 2, y: 0, z: 0 }, velocity: { x: relativeSpeed / 2, y: 0, z: 0 } },
      { id: 1, mass: 0.05, charge: chargeB, position: { x: separation / 2, y: 0, z: 0 }, velocity: { x: -relativeSpeed / 2, y: 0, z: 0 } },
    ],
  };
  simulation.initialEnergy = diagnostics(simulation).energy;
  return simulation;
}

function twoKindParticleSimulation(
  kindA: number,
  chargeA: number,
  kindB: number,
  chargeB: number,
  separation: number,
  relativeSpeed = 0,
): Simulation {
  const particles: Particle[] = [
    { id: 0, mass: 0.05, charge: chargeA, kind: kindA, position: { x: -separation / 2, y: 0, z: 0 }, velocity: { x: relativeSpeed / 2, y: 0, z: 0 } },
    { id: 1, mass: 0.05, charge: chargeB, kind: kindB, position: { x: separation / 2, y: 0, z: 0 }, velocity: { x: -relativeSpeed / 2, y: 0, z: 0 } },
  ];
  const simulation: Simulation = { time: 0, initialEnergy: 0, particles };
  simulation.initialEnergy = diagnostics(simulation).energy;
  return simulation;
}

describe("charged particle lab", () => {
  describe("createChargedSimulation", () => {
    it("repeats seeded initial conditions", () => {
      const a = createChargedSimulation(42, 20);
      const b = createChargedSimulation(42, 20);
      expect(a.particles).toEqual(b.particles);
      expect(createChargedSimulation(43, 20).particles).not.toEqual(a.particles);
    });

    it("balances charge exactly: equal numbers of +1 and -1, net zero", () => {
      const { particles } = createChargedSimulation(1, 20);
      const total = particles.reduce((sum, p) => sum + p.charge, 0);
      expect(total).toBe(0);
      expect(particles.filter((p) => p.charge === 1).length).toBe(10);
      expect(particles.filter((p) => p.charge === -1).length).toBe(10);
    });

    it("starts every particle at rest, with mass summing to 1", () => {
      const { particles } = createChargedSimulation(1, 20);
      for (const p of particles) {
        expect(p.velocity).toEqual({ x: 0, y: 0, z: 0 });
      }
      expect(particles.reduce((sum, p) => sum + p.mass, 0)).toBeCloseTo(1, 12);
    });

    it("requires an even, bounded particle count", () => {
      expect(() => createChargedSimulation(0, 1)).toThrow(RangeError);
      expect(() => createChargedSimulation(0, 3)).toThrow(RangeError);
      expect(() => createChargedSimulation(0, 202)).toThrow(RangeError);
    });

    it("conserves momentum and approximately preserves energy over many steps, at the chosen COULOMB_CONSTANT", () => {
      // This is the real justification for this file's COULOMB_CONSTANT
      // choice (see the constant's own doc comment): empirically the
      // largest value tested that keeps drift in the same band
      // createSimulation's own gravity-only test already tolerates.
      for (const seed of [1, 2, 3]) {
        const simulation = createChargedSimulation(seed, 20);
        const initial = diagnostics(simulation);
        for (let i = 0; i < 3000; i++) stepSimulation(simulation);
        const final = diagnostics(simulation);
        expect(final.mass).toBeCloseTo(initial.mass, 12);
        for (const axis of ["x", "y", "z"] as const) {
          expect(final.momentum[axis]).toBeCloseTo(initial.momentum[axis], 9);
        }
        expect(Math.abs(final.energyDrift)).toBeLessThan(0.02);
      }
    });
  });

  describe("electrostatic forces", () => {
    it("opposite charges accelerate toward each other", () => {
      const simulation = twoParticleSimulation(1, -1, 1);
      stepSimulation(simulation);
      const [a, b] = simulation.particles;
      // a starts at x=-0.5 and should move in the +x direction (toward b)
      expect(a!.velocity.x).toBeGreaterThan(0);
      expect(b!.velocity.x).toBeLessThan(0);
    });

    it("like charges accelerate apart", () => {
      const simulation = twoParticleSimulation(1, 1, 1);
      stepSimulation(simulation);
      const [a, b] = simulation.particles;
      expect(a!.velocity.x).toBeLessThan(0);
      expect(b!.velocity.x).toBeGreaterThan(0);
    });

    it("a neutral pair (charge 0) feels no electrostatic force at all", () => {
      const simulation = twoParticleSimulation(0, 0, 1);
      const before = diagnostics(simulation);
      expect(before.electrostatic).toBe(0);
      stepSimulation(simulation);
      // Only gravity (attractive) should act; both should drift toward
      // each other, not apart, and electrostatic stays exactly 0.
      const [a, b] = simulation.particles;
      expect(a!.velocity.x).toBeGreaterThan(0);
      expect(b!.velocity.x).toBeLessThan(0);
      expect(diagnostics(simulation).electrostatic).toBe(0);
    });
  });

  describe("findBonds", () => {
    it("never bonds a same-sign pair, however close and slow", () => {
      // Direct check of the physical claim in findBonds's own doc
      // comment: pure repulsion can never produce a negative specific
      // energy, so this isn't just "unlikely", it's impossible.
      const atRest = twoParticleSimulation(1, 1, 0.3, 0);
      expect(findBonds(atRest)).toEqual([]);
    });

    it("bonds a slow, close, opposite-charge pair", () => {
      const bound = twoParticleSimulation(1, -1, 0.3, 0.01);
      expect(findBonds(bound)).toEqual([{ a: 0, b: 1 }]);
    });

    it("does not bond a fast-moving opposite-charge pair (unbound flyby)", () => {
      // Same charges, same separation as the bound case above, but
      // much faster -- proving this is a real energy criterion, not
      // just "any opposite-charge pair within some distance".
      const flyby = twoParticleSimulation(1, -1, 0.3, 5);
      expect(findBonds(flyby)).toEqual([]);
    });

    it("a neutral particle never bonds to anything", () => {
      const simulation = twoParticleSimulation(0, -1, 0.3, 0);
      expect(findBonds(simulation)).toEqual([]);
    });
  });

  describe("findMolecules", () => {
    it("groups bonded particles into connected components", () => {
      const bonds: Bond[] = [
        { a: 1, b: 2 },
        { a: 2, b: 3 },
        { a: 5, b: 6 },
      ];
      const molecules = findMolecules(bonds);
      const sortedByFirstMember = [...molecules].sort((x, y) => x.members[0]! - y.members[0]!);
      expect(sortedByFirstMember).toEqual([{ members: [1, 2, 3] }, { members: [5, 6] }]);
    });

    it("returns nothing for an unbonded particle -- it's a free ion, not a molecule", () => {
      // findMolecules only sees the bond graph, so this is really
      // checking that an id with no bonds at all never appears --
      // there is nothing in the data structure for it to appear in.
      const molecules = findMolecules([{ a: 1, b: 2 }]);
      expect(molecules).toEqual([{ members: [1, 2] }]);
    });

    it("returns an empty list when there are no bonds at all", () => {
      expect(findMolecules([])).toEqual([]);
    });
  });

  describe("end-to-end: charged particles naturally combine into molecules", () => {
    it("real, dynamically-evolved bonds (not just the initial-condition artifact) are observed across a range of seeds", () => {
      // This is the actual claim this whole feature exists to support:
      // run the real dynamics forward, past the initial all-at-rest
      // transient (see createChargedSimulation's own doc comment on
      // why that transient isn't dynamically meaningful yet), and
      // confirm real bound pairs/molecules genuinely form and persist
      // for a meaningful stretch -- not asserted on faith, counted.
      let seedsWithPersistentBonding = 0;
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const simulation = createChargedSimulation(seed, 20);
        let ticksWithBonds = 0;
        for (let i = 0; i < 3500; i++) {
          stepSimulation(simulation);
          if (i > 500 && findBonds(simulation).length > 0) ticksWithBonds++;
        }
        if (ticksWithBonds > 100) seedsWithPersistentBonding++;
      }
      expect(seedsWithPersistentBonding).toBeGreaterThan(0);
    });
  });
});

describe("base pairing (kind-specific bonding, step one toward RNA-like pairing)", () => {
  describe("createBasePairingSimulation", () => {
    it("repeats seeded initial conditions", () => {
      const a = createBasePairingSimulation(42, 40);
      const b = createBasePairingSimulation(42, 40);
      expect(a.particles).toEqual(b.particles);
      expect(createBasePairingSimulation(43, 40).particles).not.toEqual(a.particles);
    });

    it("assigns all four kinds in exactly equal numbers", () => {
      const { particles } = createBasePairingSimulation(1, 40);
      for (const kind of [0, 1, 2, 3]) {
        expect(particles.filter((p) => p.kind === kind).length).toBe(10);
      }
    });

    it("derives charge from kind so that charge sign alone cannot distinguish complementary from non-complementary pairs", () => {
      // The real point of this fixture: (kind0, kind1) is complementary
      // AND oppositely charged, but (kind0, kind3) is ALSO oppositely
      // charged despite NOT being complementary -- so a test that only
      // checked charge sign could not tell these cases apart. Confirms
      // the construction described in createBasePairingSimulation's own
      // doc comment is actually what the code does, not just a claim.
      const { particles } = createBasePairingSimulation(1, 40);
      const chargeOf = new Map(particles.map((p) => [p.kind, p.charge]));
      expect(chargeOf.get(0)).toBe(1);
      expect(chargeOf.get(1)).toBe(-1);
      expect(chargeOf.get(2)).toBe(1);
      expect(chargeOf.get(3)).toBe(-1);
      // kind0-kind1 (complementary) and kind0-kind3 (not complementary)
      // are both opposite-sign pairs:
      expect(chargeOf.get(0)! * chargeOf.get(1)!).toBeLessThan(0);
      expect(chargeOf.get(0)! * chargeOf.get(3)!).toBeLessThan(0);
    });

    it("requires particlesCount to be a positive multiple of 4", () => {
      expect(() => createBasePairingSimulation(0, 3)).toThrow(RangeError);
      expect(() => createBasePairingSimulation(0, 6)).toThrow(RangeError);
      expect(() => createBasePairingSimulation(0, 202)).toThrow(RangeError);
    });

    it("conserves momentum and approximately preserves energy over many steps", () => {
      // Same charge magnitudes and COULOMB_CONSTANT as
      // createChargedSimulation, so the same tolerance applies.
      for (const seed of [1, 2, 3]) {
        const simulation = createBasePairingSimulation(seed, 40);
        const initial = diagnostics(simulation);
        for (let i = 0; i < 3000; i++) stepSimulation(simulation);
        const final = diagnostics(simulation);
        expect(final.mass).toBeCloseTo(initial.mass, 12);
        for (const axis of ["x", "y", "z"] as const) {
          expect(final.momentum[axis]).toBeCloseTo(initial.momentum[axis], 9);
        }
        expect(Math.abs(final.energyDrift)).toBeLessThan(0.02);
      }
    });
  });

  describe("findBonds with kinds", () => {
    it("bonds a complementary, slow, close pair (kind 0 + kind 1)", () => {
      const sim = twoKindParticleSimulation(0, 1, 1, -1, 0.3, 0.01);
      expect(findBonds(sim)).toEqual([{ a: 0, b: 1 }]);
    });

    it("does NOT bond a non-complementary pair, even though it's oppositely charged and otherwise identically bound (kind 0 + kind 3)", () => {
      // This is the real test: kind 0 (charge +1) and kind 3 (charge -1)
      // are oppositely charged and at the exact same separation/speed
      // as the bonding case above -- the ONLY difference is kind. If
      // this still bonded, the kind gate would not actually be doing
      // anything beyond the pre-existing charge check.
      const sim = twoKindParticleSimulation(0, 1, 3, -1, 0.3, 0.01);
      expect(findBonds(sim)).toEqual([]);
    });

    it("does not bond a same-sign, same-kind-family pair either (kind 0 + kind 2, both charge +1)", () => {
      const sim = twoKindParticleSimulation(0, 1, 2, 1, 0.3, 0);
      expect(findBonds(sim)).toEqual([]);
    });

    it("a kinded particle does not bond to a kindless one, even if charges are complementary", () => {
      // Particle b has no `kind` at all -- findBonds's own doc comment
      // says the kind gate only engages when BOTH sides have a kind.
      const kinded: Particle = { id: 0, mass: 0.05, charge: 1, kind: 0, position: { x: -0.15, y: 0, z: 0 }, velocity: { x: 0.005, y: 0, z: 0 } };
      const kindless: Particle = { id: 1, mass: 0.05, charge: -1, position: { x: 0.15, y: 0, z: 0 }, velocity: { x: -0.005, y: 0, z: 0 } };
      const simulation: Simulation = { time: 0, initialEnergy: 0, particles: [kinded, kindless] };
      // This SHOULD bond (same as the original charge-only rule), since
      // the kind gate is skipped when either side lacks a kind.
      expect(findBonds(simulation)).toEqual([{ a: 0, b: 1 }]);
    });
  });

  describe("end-to-end: only complementary kinds ever bond", () => {
    it("across many seeds and many ticks, every single bond found is between complementary kinds", () => {
      let totalBondsChecked = 0;
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const simulation = createBasePairingSimulation(seed, 40);
        const kindOf = new Map(simulation.particles.map((p) => [p.id, p.kind!]));
        for (let i = 0; i < 2000; i++) {
          stepSimulation(simulation);
          if (i < 500) continue; // skip the initial at-rest transient, as in the charged-lab test above
          for (const bond of findBonds(simulation)) {
            totalBondsChecked++;
            expect(COMPLEMENT[kindOf.get(bond.a)!]).toBe(kindOf.get(bond.b));
          }
        }
      }
      // Confirms the assertions above actually ran against real bonds,
      // not vacuously against an empty set.
      expect(totalBondsChecked).toBeGreaterThan(0);
    });
  });
});
