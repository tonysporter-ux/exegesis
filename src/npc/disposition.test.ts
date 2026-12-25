import { describe, expect, it } from "vitest";
import type { TrackedOrganism } from "@biology/metabolism";
import type { Drive, DriveComponent } from "@biology/drives";
import { computeDisposition } from "./disposition";

function organism(energy: number, energyCapacity: number): TrackedOrganism {
  return {
    id: 1,
    memberGlobIds: [1],
    x: 0,
    y: 0,
    totalSize: 1,
    energy,
    energyCapacity,
    age: 0,
    alive: true,
    generation: 0,
  };
}

function component(magnitude: number): DriveComponent {
  // dx/dy are irrelevant to disposition -- only magnitude is read --
  // but kept internally consistent (magnitude = hypot(dx,dy), dy=0)
  // rather than fabricating a value a real Drive could never produce.
  return { dx: magnitude, dy: 0, magnitude };
}

function drive(parts: {
  sustenance?: number;
  integrity: number;
  social: number;
  light?: number;
}): Drive {
  const components: Drive["components"] = {
    ...(parts.sustenance !== undefined ? { sustenance: component(parts.sustenance) } : {}),
    integrity: component(parts.integrity),
    social: component(parts.social),
    ...(parts.light !== undefined ? { light: component(parts.light) } : {}),
  };
  // dx/dy/magnitude at the Drive level aren't read by computeDisposition
  // at all -- only components are -- so a trivial consistent value
  // suffices here.
  return { dx: 0, dy: 0, magnitude: 0, components };
}

describe("computeDisposition -- deathFear", () => {
  it("is 0 at a full energy reserve", () => {
    const d = computeDisposition(organism(10, 10), drive({ integrity: 1, social: 1 }));
    expect(d.deathFear).toBe(0);
  });

  it("is 1 at a fully empty energy reserve", () => {
    const d = computeDisposition(organism(0, 10), drive({ integrity: 1, social: 1 }));
    expect(d.deathFear).toBe(1);
  });

  it("is 0.5 at exactly half reserve -- linear, matching hungerMultiplier's own documented 1x..2x range", () => {
    const d = computeDisposition(organism(5, 10), drive({ integrity: 1, social: 1 }));
    expect(d.deathFear).toBeCloseTo(0.5, 10);
  });

  it("is 0 (not NaN or a spurious fear signal) when energyCapacity is 0 -- matches metabolism.ts's own documented energyFraction(capacity<=0) => 1 convention, reused rather than reinvented", () => {
    const d = computeDisposition(organism(0, 0), drive({ integrity: 1, social: 1 }));
    expect(d.deathFear).toBe(0);
  });
});

describe("computeDisposition -- dominant desire", () => {
  it("picks whichever present component has the largest magnitude", () => {
    const d = computeDisposition(organism(10, 10), drive({ sustenance: 0.2, integrity: 0.1, social: 5, light: 0.3 }));
    expect(d.dominant?.name).toBe("social");
    expect(d.dominant?.component.magnitude).toBe(5);
  });

  it("never nominates an absent component (sustenance/light) over a smaller but present one", () => {
    // sustenance and light are both absent here (no real channels, no
    // lightMetabolism trait) -- a bug that defaulted an absent
    // component to magnitude 0-but-present, or worse treated "absent"
    // as "infinite", would show up here as a wrong or crashing result.
    const d = computeDisposition(organism(10, 10), drive({ integrity: 0.4, social: 0.1 }));
    expect(d.dominant?.name).toBe("integrity");
  });

  it("switches which desire dominates as the inputs change -- not hardcoded to one name", () => {
    const social = computeDisposition(organism(10, 10), drive({ integrity: 0.1, social: 0.9 }));
    const integrity = computeDisposition(organism(10, 10), drive({ integrity: 0.9, social: 0.1 }));
    expect(social.dominant?.name).toBe("social");
    expect(integrity.dominant?.name).toBe("integrity");
  });

  it("is undefined when every present component has magnitude 0 -- not a false positive on some arbitrary first component", () => {
    const d = computeDisposition(organism(10, 10), drive({ integrity: 0, social: 0 }));
    expect(d.dominant).toBeUndefined();
  });

  it("is independent of deathFear -- a starving organism's dominant desire is still whichever drive component is largest, not overridden by hunger", () => {
    const starving = computeDisposition(organism(0, 10), drive({ integrity: 0.9, social: 0.1 }));
    expect(starving.dominant?.name).toBe("integrity");
    expect(starving.deathFear).toBe(1);
  });
});
