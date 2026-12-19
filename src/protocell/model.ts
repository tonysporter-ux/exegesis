import { createRng } from "../core/rng";

export const SIZE = 32;
export const CELLS = SIZE * SIZE;
export const MAX_STEPS = 10000;
export const BARRIER = 0.62;
const HISTORY_LIMIT = 200;

export interface Compartment {
  id: number;
  parent: number | null;
  cells: number[];
}

export interface Sample {
  step: number;
  compartments: number;
  area: number;
  lipid: number;
  transport: number;
}

export interface Lab {
  version: 1;
  seed: number;
  step: number;
  food: number[];
  lipid: number[];
  waste: number[];
  energy: number[];
  initialMass: number;
  initialEnergy: number;
  massIn: number;
  massOut: number;
  energyIn: number;
  energyOut: number;
  energyUsed: number;
  transport: number;
  nextId: number;
  compartments: Compartment[];
  events: string[];
  history: Sample[];
}

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

export function createLab(seed: number): Lab {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Seed must be an unsigned 32-bit integer.");
  const rng = createRng(seed).child("protocell-phase");
  const lipid = Array.from({ length: CELLS }, () => 0.68 + (rng.next() - 0.5) * 0.08);
  const food = Array<number>(CELLS).fill(0.35);
  const waste = Array<number>(CELLS).fill(0);
  const energy = Array<number>(CELLS).fill(0.2);
  return {
    version: 1, seed, step: 0, food, lipid, waste, energy,
    initialMass: sum(food) + sum(lipid), initialEnergy: sum(energy),
    massIn: 0, massOut: 0, energyIn: 0, energyOut: 0, energyUsed: 0,
    transport: 0, nextId: 1, compartments: [], events: [], history: [],
  };
}

export function permeability(a: number, b: number): number {
  return 0.02 + 0.98 * (1 - Math.min(1, Math.max(a, b))) ** 4;
}

function neighbors(i: number): number[] {
  const x = i % SIZE;
  const y = Math.floor(i / SIZE);
  const result: number[] = [];
  if (x > 0) result.push(i - 1);
  if (x < SIZE - 1) result.push(i + 1);
  if (y > 0) result.push(i - SIZE);
  if (y < SIZE - 1) result.push(i + SIZE);
  return result;
}

const adjacent = Array.from({ length: CELLS }, (_, i) => neighbors(i));

/** Connected low-lipid regions not connected to the outside of the domain. */
export function enclosedRegions(lipid: number[]): number[][] {
  const seen = new Uint8Array(CELLS);
  const regions: number[][] = [];
  for (let start = 0; start < CELLS; start++) {
    if (seen[start] || lipid[start]! >= BARRIER) continue;
    const cells = [start];
    seen[start] = 1;
    let open = false;
    for (let p = 0; p < cells.length; p++) {
      const i = cells[p]!;
      if (i % SIZE === 0 || i % SIZE === SIZE - 1 || i < SIZE || i >= CELLS - SIZE) open = true;
      for (const j of adjacent[i]!) {
        if (!seen[j] && lipid[j]! < BARRIER) {
          seen[j] = 1;
          cells.push(j);
        }
      }
    }
    if (!open) regions.push(cells);
  }
  return regions;
}

/** Associate regions by actual cell overlap; no material is created by a split. */
export function updateCompartments(lab: Lab): void {
  const regions = enclosedRegions(lab.lipid);
  const previous = lab.compartments;
  const owner = new Int32Array(CELLS);
  previous.forEach((c, i) => c.cells.forEach(cell => { owner[cell] = i + 1; }));
  const overlaps = regions.map(cells => {
    const counts = new Map<number, number>();
    for (const cell of cells) {
      const old = owner[cell]!;
      if (old) counts.set(old - 1, (counts.get(old - 1) ?? 0) + 1);
    }
    return counts;
  });
  const candidates: { region: number; old: number; count: number }[] = [];
  overlaps.forEach((counts, region) => counts.forEach((count, old) => candidates.push({ region, old, count })));
  candidates.sort((a, b) => b.count - a.count || a.old - b.old || a.region - b.region);
  const assigned = new Map<number, number>();
  const used = new Set<number>();
  for (const c of candidates) {
    if (!assigned.has(c.region) && !used.has(c.old)) {
      assigned.set(c.region, c.old);
      used.add(c.old);
    }
  }
  const current = regions.map((cells, i): Compartment => {
    const oldIndex = assigned.get(i);
    if (oldIndex !== undefined) {
      const old = previous[oldIndex]!;
      return { id: old.id, parent: old.parent, cells };
    }
    const best = [...overlaps[i]!.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    const parent = best ? previous[best[0]]!.id : null;
    const id = lab.nextId++;
    if (best) {
      const inherited = cells.filter(cell => owner[cell] === best[0] + 1);
      const inventory = (field: number[]): string =>
        inherited.reduce((total, cell) => total + field[cell]!, 0).toFixed(3);
      lab.events.push(`Step ${lab.step}: enclosure ${id} separated from ${parent}; overlap ${inherited.length} cells, food ${inventory(lab.food)}, amphiphile ${inventory(lab.lipid)}, waste ${inventory(lab.waste)}, energy ${inventory(lab.energy)}.`);
    } else {
      lab.events.push(`Step ${lab.step}: enclosure ${id} detected.`);
    }
    return { id, parent, cells };
  });
  for (const old of previous) {
    if (!current.some(c => c.id === old.id)) lab.events.push(`Step ${lab.step}: enclosure ${old.id} opened or merged.`);
  }
  lab.compartments = current;
  lab.events = lab.events.slice(-HISTORY_LIMIT);
}

function transfer(field: number[], i: number, j: number, amount: number): number {
  const moved = Math.max(-field[j]!, Math.min(field[i]!, amount));
  field[i]! -= moved;
  field[j]! += moved;
  return Math.abs(moved);
}

export function stepLab(lab: Lab): void {
  if (lab.step >= MAX_STEPS) return;
  const chemicalPotential = lab.lipid.map((u, i) => {
    let lap = 0;
    for (const j of adjacent[i]!) lap += lab.lipid[j]! - u;
    return 2 * u * (1 - u) * (1 - 2 * u) - 0.8 * lap;
  });
  let transport = 0;
  for (let i = 0; i < CELLS; i++) {
    for (const j of adjacent[i]!) {
      if (j < i) continue;
      const perm = permeability(lab.lipid[i]!, lab.lipid[j]!);
      for (const field of [lab.food, lab.waste, lab.energy]) {
        transport += transfer(field, i, j, 0.12 * perm * (field[i]! - field[j]!));
      }
      const flux = 0.015 * (chemicalPotential[i]! - chemicalPotential[j]!);
      // Lipid occupancy is bounded by one; all transfers remain conservative.
      const bounded = Math.max(-(1 - lab.lipid[i]!), Math.min(1 - lab.lipid[j]!, flux));
      transfer(lab.lipid, i, j, bounded);
    }
  }
  for (let i = 0; i < CELLS; i++) {
    const made = Math.min(lab.food[i]!, lab.energy[i]!, 1 - lab.lipid[i]!,
      0.002 * lab.food[i]! * lab.energy[i]! * (0.1 + lab.lipid[i]!));
    lab.food[i]! -= made;
    lab.lipid[i]! += made;
    lab.energy[i]! -= made;
    lab.energyUsed += made;
    const decay = 0.0003 * lab.lipid[i]!;
    lab.lipid[i]! -= decay;
    lab.waste[i]! += decay;
    if (i % SIZE === 0 || i % SIZE === SIZE - 1 || i < SIZE || i >= CELLS - SIZE) {
      const access = permeability(lab.lipid[i]!, lab.lipid[i]!);
      const foodIn = 0.002 * access;
      const energyIn = 0.002 * access;
      const wasteOut = Math.min(lab.waste[i]!, 0.004 * access * lab.waste[i]!);
      const energyOut = Math.min(lab.energy[i]!, 0.001 * access * lab.energy[i]!);
      lab.food[i]! += foodIn;
      lab.energy[i]! += energyIn - energyOut;
      lab.waste[i]! -= wasteOut;
      lab.massIn += foodIn;
      lab.massOut += wasteOut;
      lab.energyIn += energyIn;
      lab.energyOut += energyOut;
    }
  }
  lab.transport = transport;
  lab.step++;
  updateCompartments(lab);
  if (lab.step % 20 === 0) {
    lab.history.push({
      step: lab.step, compartments: lab.compartments.length,
      area: lab.compartments.reduce((n, c) => n + c.cells.length, 0),
      lipid: sum(lab.lipid), transport,
    });
    lab.history = lab.history.slice(-HISTORY_LIMIT);
  }
}

export function totals(lab: Lab): { mass: number; energy: number } {
  return { mass: sum(lab.food) + sum(lab.lipid) + sum(lab.waste), energy: sum(lab.energy) };
}

/** Reject malformed or oversized snapshots before replacing live state. */
export function importLab(text: string): Lab {
  if (text.length > 1_000_000) throw new Error("Snapshot is too large.");
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid snapshot.");
  const x = value as Record<string, unknown>;
  const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e9;
  const integer = (v: unknown, max: number): v is number => number(v) && Number.isInteger(v) && v <= max;
  const field = (v: unknown, max: number): v is number[] => Array.isArray(v) && v.length === CELLS && v.every(n => number(n) && n <= max);
  const numbers = ["initialMass", "initialEnergy", "massIn", "massOut", "energyIn", "energyOut", "energyUsed", "transport"];
  if (x.version !== 1 || !integer(x.seed, 0xffffffff) || !integer(x.step, MAX_STEPS) ||
      !integer(x.nextId, 1e9) || x.nextId < 1 ||
      !field(x.food, 1e6) || !field(x.lipid, 1) || !field(x.waste, 1e6) || !field(x.energy, 1e6) ||
      !numbers.every(k => number(x[k])) || !Array.isArray(x.compartments) || x.compartments.length > CELLS ||
      !Array.isArray(x.events) || x.events.length > HISTORY_LIMIT || !x.events.every(e => typeof e === "string" && e.length <= 200) ||
      !Array.isArray(x.history) || x.history.length > HISTORY_LIMIT) throw new Error("Invalid snapshot fields.");
  const occupied = new Set<number>();
  const ids = new Set<number>();
  for (const c of x.compartments) {
    if (!c || typeof c !== "object" || !integer(c.id, 1e9) || c.id < 1 || c.id >= x.nextId ||
        ids.has(c.id) || !(c.parent === null || (integer(c.parent, 1e9) && c.parent > 0 && c.parent < x.nextId)) ||
        !Array.isArray(c.cells) || c.cells.length === 0 || c.cells.length > CELLS) throw new Error("Invalid compartment.");
    ids.add(c.id);
    for (const cell of c.cells) {
      if (!integer(cell, CELLS - 1) || occupied.has(cell)) throw new Error("Invalid compartment cells.");
      occupied.add(cell);
    }
  }
  for (const s of x.history) {
    if (!s || typeof s !== "object" || !integer(s.step, MAX_STEPS) ||
        !integer(s.compartments, CELLS) || !integer(s.area, CELLS) ||
        !number(s.lipid) || !number(s.transport)) throw new Error("Invalid history.");
  }
  return x as unknown as Lab;
}
