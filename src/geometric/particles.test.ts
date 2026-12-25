import { describe, expect, it } from "vitest";
import type { Opening } from "./openings";
import { PARTICLE_SHAPE_CLASSES, fitsOpening, makeParticle, openingsFitting } from "./particles";
import { OPENING_KINDS } from "./openings";

function opening(kind: Opening["kind"]): Opening {
  // site/degree are irrelevant to fit -- only kind matters -- but
  // Opening requires them, so fill in plausible values.
  const degree = kind === "narrow" ? 1 : kind === "wide" ? 2 : 3;
  return { site: 0, degree, kind };
}

describe("PARTICLE_SHAPE_CLASSES", () => {
  it("is exactly OPENING_KINDS, not a separately-maintained copy", () => {
    expect(PARTICLE_SHAPE_CLASSES).toBe(OPENING_KINDS);
    expect(PARTICLE_SHAPE_CLASSES).toEqual(["narrow", "wide", "complex"]);
  });
});

describe("fitsOpening", () => {
  it("a narrow particle fits a narrow, a wide, and a complex opening", () => {
    const p = makeParticle("carbon", "narrow");
    expect(fitsOpening(p, opening("narrow"))).toBe(true);
    expect(fitsOpening(p, opening("wide"))).toBe(true);
    expect(fitsOpening(p, opening("complex"))).toBe(true);
  });

  it("a wide particle fits a wide or complex opening but not a narrow one", () => {
    const p = makeParticle("nitrogen", "wide");
    expect(fitsOpening(p, opening("narrow"))).toBe(false);
    expect(fitsOpening(p, opening("wide"))).toBe(true);
    expect(fitsOpening(p, opening("complex"))).toBe(true);
  });

  it("a complex particle fits only a complex opening", () => {
    const p = makeParticle("sulfur", "complex");
    expect(fitsOpening(p, opening("narrow"))).toBe(false);
    expect(fitsOpening(p, opening("wide"))).toBe(false);
    expect(fitsOpening(p, opening("complex"))).toBe(true);
  });

  it("fit depends only on shape-class, not on species", () => {
    const narrowOpening = opening("narrow");
    for (const species of ["carbon", "nitrogen", "sulfur"] as const) {
      expect(fitsOpening(makeParticle(species, "narrow"), narrowOpening)).toBe(true);
    }
  });
});

describe("openingsFitting", () => {
  it("filters a mixed list of openings down to the ones a given particle can pass", () => {
    const mixed: Opening[] = [opening("narrow"), opening("wide"), opening("complex"), opening("narrow")];
    const narrowParticle = makeParticle("carbon", "narrow");
    expect(openingsFitting(narrowParticle, mixed)).toHaveLength(4);

    const wideParticle = makeParticle("carbon", "wide");
    expect(openingsFitting(wideParticle, mixed)).toEqual([mixed[1], mixed[2]]);

    const complexParticle = makeParticle("carbon", "complex");
    expect(openingsFitting(complexParticle, mixed)).toEqual([mixed[2]]);
  });

  it("returns an empty list when nothing fits", () => {
    const onlyNarrow: Opening[] = [opening("narrow"), opening("narrow")];
    expect(openingsFitting(makeParticle("carbon", "complex"), onlyNarrow)).toEqual([]);
  });

  it("preserves the original order of the openings it keeps", () => {
    const mixed: Opening[] = [opening("wide"), opening("narrow"), opening("complex"), opening("wide")];
    const wideParticle = makeParticle("carbon", "wide");
    expect(openingsFitting(wideParticle, mixed)).toEqual([mixed[0], mixed[2], mixed[3]]);
  });
});
