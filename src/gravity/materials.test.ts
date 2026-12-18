import { describe, expect, it } from "vitest";
import { createRng } from "@core/rng";
import {
  MATERIAL_PALETTE,
  materialDef,
  pickStartingMaterial,
  FROST_LINE_DISTANCE,
  pureComposition,
  combineCompositions,
  dominantMaterial,
  volumeForMass,
  radiusFromVolume,
  compositionDensity,
  temperatureAfterImpact,
  isMolten,
  materialLabel,
  AMBIENT_TEMPERATURE_K,
  materialLayers,
  surfaceMaterial,
  surfaceLabel,
  materialPhase,
  materialStateLabel,
  isMaterialMolten,
} from "./materials";

describe("pickStartingMaterial", () => {
  it("is deterministic for the same seed and distance", () => {
    const a = pickStartingMaterial(createRng(42), 2.5);
    const b = pickStartingMaterial(createRng(42), 2.5);
    expect(a).toBe(b);
  });

  it("picks overwhelmingly rocky/metal materials well inside the frost line", () => {
    const rng = createRng(7);
    const icyGasCount = Array.from({ length: 500 }, () => pickStartingMaterial(rng, FROST_LINE_DISTANCE - 2)).filter(
      (m) => m === "water ice" || m === "hydrogen-helium gas",
    ).length;
    expect(icyGasCount).toBeLessThan(25); // < 5% -- ramp should be ~0 this far inside
  });

  it("picks overwhelmingly icy/gas materials well beyond the frost line", () => {
    const rng = createRng(7);
    const rockyCount = Array.from({ length: 500 }, () => pickStartingMaterial(rng, FROST_LINE_DISTANCE + 2)).filter(
      (m) => m === "silicate rock" || m === "iron-nickel" || m === "carbon" || m === "mercury",
    ).length;
    expect(rockyCount).toBeLessThan(25);
  });

  it("only ever returns a name in the real material palette", () => {
    const rng = createRng(99);
    for (let i = 0; i < 200; i++) {
      const m = pickStartingMaterial(rng, 2 + rng.next() * 4);
      expect(MATERIAL_PALETTE.some((def) => def.name === m)).toBe(true);
    }
  });
});

describe("compositions", () => {
  it("a pure composition is 100% one material", () => {
    const c = pureComposition("iron-nickel");
    expect(c).toEqual([{ material: "iron-nickel", massFraction: 1 }]);
    expect(dominantMaterial(c)).toBe("iron-nickel");
  });

  it("combining two different pure materials mass-weights correctly and sums to 1", () => {
    const rock = pureComposition("silicate rock");
    const iron = pureComposition("iron-nickel");
    const combined = combineCompositions(rock, 3, iron, 1);
    const total = combined.reduce((s, f) => s + f.massFraction, 0);
    expect(total).toBeCloseTo(1, 10);
    const rockFraction = combined.find((f) => f.material === "silicate rock")!.massFraction;
    expect(rockFraction).toBeCloseTo(0.75, 10);
    expect(dominantMaterial(combined)).toBe("silicate rock");
  });

  it("combining the same material from both parents sums into one entry, not two", () => {
    const a = pureComposition("water ice");
    const b = pureComposition("water ice");
    const combined = combineCompositions(a, 2, b, 5);
    expect(combined).toHaveLength(1);
    expect(combined[0]!.massFraction).toBeCloseTo(1, 10);
  });

  it("a mixed composition's dominant material is whichever fraction is largest", () => {
    const mixed = [
      { material: "carbon" as const, massFraction: 0.3 },
      { material: "iron-nickel" as const, massFraction: 0.7 },
    ];
    expect(dominantMaterial(mixed)).toBe("iron-nickel");
  });
});

describe("density and volume", () => {
  it("a denser material occupies less volume for the same mass", () => {
    const ironVolume = volumeForMass(1, materialDef("iron-nickel").density);
    const iceVolume = volumeForMass(1, materialDef("water ice").density);
    expect(ironVolume).toBeLessThan(iceVolume);
  });

  it("radiusFromVolume is positive and increasing in volume", () => {
    const r1 = radiusFromVolume(1);
    const r2 = radiusFromVolume(8);
    expect(r1).toBeGreaterThan(0);
    expect(r2).toBeGreaterThan(r1);
  });

  it("compositionDensity of a pure composition matches that material's own reference density", () => {
    expect(compositionDensity(pureComposition("mercury"))).toBeCloseTo(materialDef("mercury").density, 10);
  });

  it("compositionDensity of a 50/50 mix is the simple average of the two reference densities", () => {
    const mix = [
      { material: "water ice" as const, massFraction: 0.5 },
      { material: "iron-nickel" as const, massFraction: 0.5 },
    ];
    const expected = (materialDef("water ice").density + materialDef("iron-nickel").density) / 2;
    expect(compositionDensity(mix)).toBeCloseTo(expected, 10);
  });
});

describe("temperatureAfterImpact (real reduced-mass KE -> heat)", () => {
  it("a zero-relative-velocity merge produces exactly the mass-weighted average temperature (no impact heat)", () => {
    const t = temperatureAfterImpact(2, 100, 1, 0, 2, 300, 1, 0); // same velocity vector -> zero relative speed
    expect(t).toBeCloseTo(200, 10);
  });

  it("a higher relative velocity produces a strictly higher final temperature", () => {
    const slow = temperatureAfterImpact(1, 150, 0, 0, 1, 150, 0.1, 0);
    const fast = temperatureAfterImpact(1, 150, 0, 0, 1, 150, 5, 0);
    expect(fast).toBeGreaterThan(slow);
  });

  it("is symmetric under swapping which body is 'a' and which is 'b'", () => {
    const ab = temperatureAfterImpact(1.5, 180, 2, -1, 0.5, 220, -1, 3);
    const ba = temperatureAfterImpact(0.5, 220, -1, 3, 1.5, 180, 2, -1);
    expect(ab).toBeCloseTo(ba, 10);
  });

  it("a gentle merge at this sim's own real particle-mass scale barely heats a body at all", () => {
    const particleMass = 0.1 / 60; // this sim's own real default (60 particles)
    const t = temperatureAfterImpact(particleMass, AMBIENT_TEMPERATURE_K, 0.25, 0, particleMass, AMBIENT_TEMPERATURE_K, -0.25, 0);
    expect(t - AMBIENT_TEMPERATURE_K).toBeLessThan(10);
  });

  it("a real violent encounter at this sim's own particle-mass scale can, after enough of them, push rock past its own real melting point", () => {
    const particleMass = 0.1 / 60;
    const rock = pureComposition("silicate rock");
    expect(isMolten(rock, AMBIENT_TEMPERATURE_K)).toBe(false);
    // One violent (relative speed 6) impact alone isn't quite enough --
    // several such impacts in a row (heat compounding on the rising
    // baseline, exactly as real repeated accretion-heating does) are
    // what crosses rock's real 1473K melting point, not a single hit.
    let temp = AMBIENT_TEMPERATURE_K;
    for (let i = 0; i < 5; i++) {
      temp = temperatureAfterImpact(particleMass, temp, 3, 0, particleMass, temp, -3, 0);
    }
    expect(isMolten(rock, temp)).toBe(true);
    expect(materialLabel(rock, temp)).toBe("silicate rock (molten (lava))");
    expect(materialLabel(rock, AMBIENT_TEMPERATURE_K)).toBe("silicate rock");
  });

  it("mercury's own real melting point (234K) sits above this sim's ambient baseline (150K), so mercury starts solid, not liquid", () => {
    // Made explicit rather than assumed: this sim's stated
    // AMBIENT_TEMPERATURE_K (150) is a real disk-ambient baseline
    // choice, not derived from mercury's own 234K melting point, so
    // which side of it mercury's real value falls on is worth checking
    // directly rather than taking for granted.
    expect(materialDef("mercury").meltingPointK).toBeGreaterThan(AMBIENT_TEMPERATURE_K);
    expect(isMolten(pureComposition("mercury"), AMBIENT_TEMPERATURE_K)).toBe(false);
  });

  it("hydrogen-helium gas's real melting point (14K) sits far below ambient, so it's correctly always gaseous, never called 'molten'", () => {
    expect(materialDef("hydrogen-helium gas").meltingPointK).toBeLessThan(AMBIENT_TEMPERATURE_K);
    expect(isMolten(pureComposition("hydrogen-helium gas"), AMBIENT_TEMPERATURE_K)).toBe(true);
    expect(materialLabel(pureComposition("hydrogen-helium gas"), AMBIENT_TEMPERATURE_K)).toBe("hydrogen-helium gas (gaseous)");
  });
});

describe("real density-based differentiation (materialLayers / surfaceMaterial)", () => {
  it("orders layers from core (densest) to surface (least dense)", () => {
    const mixed = [
      { material: "iron-nickel" as const, massFraction: 0.5 },
      { material: "water ice" as const, massFraction: 0.3 },
      { material: "hydrogen-helium gas" as const, massFraction: 0.2 },
    ];
    const layers = materialLayers(mixed, 1);
    expect(layers.map((l) => l.material)).toEqual(["iron-nickel", "water ice", "hydrogen-helium gas"]);
  });

  it("layers are contiguous (each layer's inner radius is the previous layer's outer radius), starting at 0", () => {
    const mixed = [
      { material: "silicate rock" as const, massFraction: 0.6 },
      { material: "water ice" as const, massFraction: 0.4 },
    ];
    const layers = materialLayers(mixed, 1);
    expect(layers[0]!.innerRadius).toBe(0);
    expect(layers[0]!.outerRadius).toBeCloseTo(layers[1]!.innerRadius, 10);
    expect(layers[1]!.outerRadius).toBeGreaterThan(layers[0]!.outerRadius);
  });

  it("a single-material composition is one layer spanning the body's whole real volume (matches radiusFromVolume/volumeForMass directly)", () => {
    const rock = pureComposition("silicate rock");
    const layers = materialLayers(rock, 2);
    expect(layers).toHaveLength(1);
    expect(layers[0]!.innerRadius).toBe(0);
    expect(layers[0]!.outerRadius).toBeCloseTo(radiusFromVolume(volumeForMass(2, materialDef("silicate rock").density)), 10);
  });

  it("surfaceMaterial is the least-dense material present, even when it's a small minority by mass (a thin ice crust over a rocky core)", () => {
    const mostlyRockThinIce = [
      { material: "iron-nickel" as const, massFraction: 0.9 },
      { material: "water ice" as const, massFraction: 0.1 },
    ];
    expect(surfaceMaterial(mostlyRockThinIce)).toBe("water ice");
    expect(dominantMaterial(mostlyRockThinIce)).toBe("iron-nickel"); // genuinely different from surfaceMaterial here
  });

  it("surfaceLabel can show a different material AND a different molten state than materialLabel once a body has differentiated", () => {
    // Mostly solid iron-nickel core (its real 1811K melting point is far
    // above this temperature) with a thin water-ice surface crust that,
    // at this SAME shared body temperature, genuinely has melted (its
    // real 273K melting point sits well below it) -- a real icy-crust-
    // over-a-solid-interior scenario, not an invented one.
    const differentiated = [
      { material: "iron-nickel" as const, massFraction: 0.85 },
      { material: "water ice" as const, massFraction: 0.15 },
    ];
    const hotEnoughForIceNotIron = materialDef("water ice").meltingPointK + 50;
    expect(hotEnoughForIceNotIron).toBeLessThan(materialDef("iron-nickel").meltingPointK);
    expect(materialLabel(differentiated, hotEnoughForIceNotIron)).toBe("iron-nickel"); // bulk/dominant: still solid
    expect(surfaceLabel(differentiated, hotEnoughForIceNotIron)).toBe("water ice (liquid water)"); // surface: melted
  });
});

describe("real vapor phase (materialPhase / materialStateLabel) -- the mechanism behind cross-material reactions like water meeting lava", () => {
  it("water ice passes through all three real phases at its own real thresholds: solid below 273K, liquid water from 273K to just under 373K, vapor from 373K up", () => {
    expect(materialPhase("water ice", 200)).toBe("solid");
    expect(materialPhase("water ice", 300)).toBe("liquid");
    expect(materialPhase("water ice", 373)).toBe("vapor");
    expect(materialStateLabel("water ice", 200)).toBe("water ice");
    expect(materialStateLabel("water ice", 300)).toBe("water ice (liquid water)");
    expect(materialStateLabel("water ice", 373)).toBe("water ice (water vapor (steam))");
  });

  it("mercury vaporizes at its own real (famously low) boiling point, 630K, well below where any other material in the palette even melts", () => {
    expect(materialPhase("mercury", 629)).toBe("liquid");
    expect(materialPhase("mercury", 630)).toBe("vapor");
    expect(materialStateLabel("mercury", 630)).toBe("mercury (mercury vapor)");
    // at mercury's boiling point, the materials with real melting points
    // above it are still solid (water's own melting point, 273K, is
    // itself far below 630K, so it's correctly already liquid/vapor there)
    for (const other of ["carbon", "silicate rock", "iron-nickel"] as const) {
      expect(materialPhase(other, 630)).toBe("solid");
    }
  });

  it("silicate rock and iron-nickel vaporize at their own real (very high) thresholds, well above their own melting points", () => {
    const rockBoil = materialDef("silicate rock").boilingPointK!;
    const ironBoil = materialDef("iron-nickel").boilingPointK!;
    expect(materialPhase("silicate rock", rockBoil - 1)).toBe("liquid");
    expect(materialPhase("silicate rock", rockBoil)).toBe("vapor");
    expect(materialPhase("iron-nickel", ironBoil - 1)).toBe("liquid");
    expect(materialPhase("iron-nickel", ironBoil)).toBe("vapor");
  });

  it("hydrogen-helium gas has no separate vapor state: it's always past both its real transition points within this sim's reachable temperatures, so it stays 'gaseous' at any temperature this module ever checks", () => {
    expect(materialDef("hydrogen-helium gas").boilingPointK).toBeUndefined();
    expect(materialPhase("hydrogen-helium gas", AMBIENT_TEMPERATURE_K)).toBe("liquid"); // no vapor threshold to cross
    expect(materialStateLabel("hydrogen-helium gas", AMBIENT_TEMPERATURE_K)).toBe("hydrogen-helium gas (gaseous)");
  });

  it("isMaterialMolten is true for both liquid and vapor phases, not just liquid", () => {
    expect(isMaterialMolten("water ice", 300)).toBe(true); // liquid
    expect(isMaterialMolten("water ice", 373)).toBe(true); // vapor
    expect(isMaterialMolten("water ice", 200)).toBe(false); // solid
  });

  it("a real 'water meets lava' body: hot enough to vaporize its water fraction while its rock fraction has only just melted, not vaporized -- different materials genuinely diverge at the one shared body temperature", () => {
    const waterAndRock = [
      { material: "water ice" as const, massFraction: 0.2 },
      { material: "silicate rock" as const, massFraction: 0.8 },
    ];
    // just above rock's real melting point (1473K), far above water's
    // real boiling point (373K) -- a real "lava meets water" regime
    const temp = materialDef("silicate rock").meltingPointK + 50;
    expect(temp).toBeGreaterThan(materialDef("water ice").boilingPointK!);
    expect(materialPhase("water ice", temp)).toBe("vapor");
    expect(materialPhase("silicate rock", temp)).toBe("liquid"); // molten, not yet vaporized
    expect(materialLabel(waterAndRock, temp)).toBe("silicate rock (molten (lava))"); // bulk: rock, molten
    expect(surfaceLabel(waterAndRock, temp)).toBe("water ice (water vapor (steam))"); // surface: water, vaporized
  });
});
