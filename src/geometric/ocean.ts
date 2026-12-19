import { AREA_RADIUS, DIRS, degree, facingSite, type Circle } from "./model";

/** Abstract species, not calibrated molecular kinetics. Each amount is in model units. */
export const SPECIES = ["hydrogen", "carbonDioxide", "formate", "acetate", "iron", "sulfide", "organics", "phosphate"] as const;
export type Species = typeof SPECIES[number];
export type Inventory = Record<Species, number>;
export type Ocean = { cells: Map<string, Inventory>; intracellular: Map<number, Inventory>; supplied: Inventory; initial: Inventory; };
const DIFFUSION = 0.08;
const SOURCE_RATE = 0.03;
const UPTAKE_RATE = 0.12;
const key = (q: number, r: number): string => `${q},${r}`;
const empty = (): Inventory => Object.fromEntries(SPECIES.map(s => [s, 0])) as Inventory;
const valid = (q: number, r: number): boolean => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= AREA_RADIUS;
export function createOcean(circles: readonly Circle[]): Ocean {
  const cells = new Map<string, Inventory>();
  for (let q = -AREA_RADIUS; q <= AREA_RADIUS; q++) for (let r = -AREA_RADIUS; r <= AREA_RADIUS; r++) if (valid(q, r)) {
    const inv = empty();
    for (const s of SPECIES) inv[s] = 0.4 + (q + AREA_RADIUS) / (4 * AREA_RADIUS) + (r + AREA_RADIUS) / (8 * AREA_RADIUS);
    cells.set(key(q, r), inv);
  }
  const intracellular = new Map(circles.map(c => [c.id, empty()]));
  const ocean: Ocean = { cells, intracellular, supplied: empty(), initial: empty() };
  ocean.initial = totals(ocean);
  return ocean;
}
export function totals(o: Ocean): Inventory {
  const result = empty();
  for (const inv of [...o.cells.values(), ...o.intracellular.values()]) for (const s of SPECIES) result[s] += inv[s];
  return result;
}
export function massError(o: Ocean): number {
  const total = totals(o);
  return SPECIES.reduce((sum, s) => sum + Math.abs(total[s] - o.initial[s] - o.supplied[s]), 0);
}
/** Conservative pairwise diffusion, finite local availability and a continuously supplied vent. */
export function stepOcean(o: Ocean, circles: readonly Circle[]): void {
  for (const [cell, inv] of o.cells) {
    const [q, r] = cell.split(",").map(Number);
    for (const [dq, dr] of DIRS.slice(0, 3)) {
      const other = o.cells.get(key(q! + dq, r! + dr));
      if (!other) continue;
      for (const s of SPECIES) {
        const delta = DIFFUSION * (inv[s] - other[s]);
        inv[s] -= delta; other[s] += delta;
      }
    }
  }
  const vent = o.cells.get(key(-AREA_RADIUS, 0))!;
  for (const s of SPECIES) { const amount = SOURCE_RATE * (s === "hydrogen" || s === "iron" ? 2 : 1); vent[s] += amount; o.supplied[s] += amount; }
  for (const c of circles) {
    const inv = o.cells.get(key(c.q, c.r));
    if (!inv) continue;
    let inside = o.intracellular.get(c.id);
    if (!inside) { inside = empty(); o.intracellular.set(c.id, inside); }
    // Uptake is driven by exposed perimeter connectivity, not a designated metabolic shape.
    const exposure = DIRS.reduce((sum, _, d) => sum + Math.min(1, degree(c.graph, facingSite(d))), 0) / 6;
    for (const s of SPECIES) {
      const amount = Math.min(inv[s], inv[s] * UPTAKE_RATE * exposure);
      inv[s] -= amount; inside[s] += amount;
    }
  }
}
export function concentration(o: Ocean, q: number, r: number, s: Species): number { return o.cells.get(key(q, r))?.[s] ?? 0; }
export function stored(o: Ocean, id: number, s: Species): number { return o.intracellular.get(id)?.[s] ?? 0; }
