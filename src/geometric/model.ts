/**
 * Geometric Circle Chemistry — a deterministic 2D artificial-chemistry
 * sandbox. Circles sit on a bounded hexagonal lattice (six-around-one
 * packing). Each circle carries 12 evenly spaced perimeter sites and an
 * internal graph of chords between those sites, stored as a 66-bit edge
 * bitset in three 22-bit words. Rotations are multiples of 30 degrees;
 * the six neighbor directions face sites 1, 3, 5, 7, 9 and 11.
 *
 * One universal local rulebook applies to every circle. Every step is
 * evaluated against an immutable copy of the previous state, proposals
 * are resolved in a fixed order, and all randomness comes from a
 * serialized xorshift stream, so a seed replays exactly. This is not a
 * claim about life or self-replication: fragments are just fragments.
 */

export const SITES = 12;
export const EDGES = 66;
export const WORD_BITS = 22;
export const AREA_RADIUS = 6;
export const MAX_INTEGRITY = 8;
export const MAX_CHORDS = 14;
export const GROW_COST = 2;
export const STEP_COST = 1;
export const SCATTER_COUNT = 24;
export const INITIAL_ENERGY = 6;
export const INITIAL_RESERVE = 4;
/** Default finite energy budget; capacity 0 means an unlimited (open) input. */
export const RESERVOIR = 3000;
export const INPUT_PER_TICK = 2;
export const MAX_INPUT_RATE = 50;
export const MAX_CAPACITY = 10_000_000;

export const RULES = ["adhere", "release", "transfer", "rearrange", "grow", "prune", "rotate", "drift", "stressBreak", "fragment", "mutate"] as const;
export type Rule = (typeof RULES)[number];

/** Three 22-bit words holding the 66 possible chords. */
export type Graph = [number, number, number];
export type Circle = {
  id: number; q: number; r: number; rot: number; graph: Graph;
  energy: number; integrity: number; reserve: number;
};
export type Bond = { a: number; b: number };
export type Event = { tick: number; circle: number; rule: Rule; text: string };
export type StartMode = "cluster" | "scatter";
export type State = {
  version: 1; seed: number; rng: number; tick: number; mode: StartMode;
  circles: Circle[]; bonds: Bond[]; nextId: number;
  capacity: number; rate: number; injected: number; heat: number; initialEnergy: number; initialMaterial: number;
  counts: Record<Rule, number>; nullContacts: number; events: Event[];
};

/** Flat-top axial directions; direction d points at angle 30 + 60d degrees. */
export const DIRS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
export function facingSite(dir: number): number { return 2 * dir + 1; }
export function opposite(dir: number): number { return (dir + 3) % 6; }
export function inArea(q: number, r: number): boolean {
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= AREA_RADIUS;
}
export function cellKey(q: number, r: number): number { return (q + 64) * 128 + (r + 64); }
export function directionTo(a: { q: number; r: number }, b: { q: number; r: number }): number {
  return DIRS.findIndex(([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r);
}

export function edgeIndex(a: number, b: number): number {
  if (a === b || a < 0 || b < 0 || a >= SITES || b >= SITES) throw new Error("Invalid chord");
  if (a > b) [a, b] = [b, a];
  return a * SITES - (a * (a + 1)) / 2 + (b - a - 1);
}
export function edgeSites(index: number): [number, number] {
  for (let a = 0; a < SITES - 1; a++) {
    const row = SITES - a - 1;
    if (index < row) return [a, a + 1 + index];
    index -= row;
  }
  throw new Error("Invalid chord index");
}
export function emptyGraph(): Graph { return [0, 0, 0]; }
export function hasEdge(g: Graph, a: number, b: number): boolean {
  const i = edgeIndex(a, b);
  return ((g[Math.floor(i / WORD_BITS)]! >>> (i % WORD_BITS)) & 1) === 1;
}
export function setEdge(g: Graph, a: number, b: number, on: boolean): void {
  const i = edgeIndex(a, b), w = Math.floor(i / WORD_BITS), bit = 1 << (i % WORD_BITS);
  g[w] = on ? g[w]! | bit : g[w]! & ~bit;
}
export function edgeList(g: Graph): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < EDGES; i++) if (((g[Math.floor(i / WORD_BITS)]! >>> (i % WORD_BITS)) & 1) === 1) out.push(edgeSites(i));
  return out;
}
export function edgeCount(g: Graph): number { return edgeList(g).length; }
export function degree(g: Graph, site: number): number {
  let d = 0;
  for (let s = 0; s < SITES; s++) if (s !== site && hasEdge(g, s, site)) d++;
  return d;
}
/** Rotate the chord graph by k steps of 30 degrees. */
export function rotateGraph(g: Graph, k: number): Graph {
  const out = emptyGraph();
  k = ((k % SITES) + SITES) % SITES;
  for (const [a, b] of edgeList(g)) setEdge(out, (a + k) % SITES, (b + k) % SITES, true);
  return out;
}
export function sameGraph(a: Graph, b: Graph): boolean { return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]; }

function random(s: State, n: number): number {
  let x = s.rng;
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  s.rng = x >>> 0;
  return s.rng % n;
}
function key(a: number, b: number): string { return a < b ? `${a},${b}` : `${b},${a}`; }
function event(s: State, circle: number, rule: Rule, text: string): void {
  s.counts[rule]++;
  s.events.push({ tick: s.tick, circle, rule, text });
  if (s.events.length > 200) s.events.shift();
}
function spend(s: State, c: Circle, amount: number): boolean {
  if (c.energy < amount) return false;
  c.energy -= amount; s.heat += amount;
  return true;
}
function motif(s: State): Graph {
  const g = emptyGraph();
  const kind = random(s, 5);
  const pairs: [number, number][] = kind === 0 ? [[0, 4], [0, 6], [0, 8]]
    : kind === 1 ? [[0, 4], [4, 8], [8, 0]]
    : kind === 2 ? [[0, 3], [3, 6], [6, 9], [9, 0]]
    : kind === 3 ? [[0, 2], [2, 4], [4, 6], [6, 8], [8, 10], [10, 0]]
    : [];
  while (kind === 4 && pairs.length < 4) {
    const a = random(s, SITES), b = random(s, SITES);
    if (a !== b && !pairs.some(([x, y]) => edgeIndex(x, y) === edgeIndex(a, b))) pairs.push([a, b]);
  }
  for (const [a, b] of pairs) setEdge(g, a, b, true);
  return rotateGraph(g, random(s, SITES));
}

export type EnergyInput = { capacity?: number; rate?: number };
export function create(seed: number, mode: StartMode = "cluster", input: EnergyInput = {}): State {
  const capacity = input.capacity ?? RESERVOIR, rate = input.rate ?? INPUT_PER_TICK;
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > MAX_CAPACITY) throw new Error(`Reservoir capacity must be an integer from 0 (unlimited) to ${MAX_CAPACITY}.`);
  if (!Number.isInteger(rate) || rate < 0 || rate > MAX_INPUT_RATE) throw new Error(`Input rate must be an integer from 0 to ${MAX_INPUT_RATE}.`);
  const s: State = {
    version: 1, seed: seed >>> 0, rng: (seed >>> 0) || 1, tick: 0, mode, circles: [], bonds: [], nextId: 0,
    capacity, rate, injected: 0, heat: 0, initialEnergy: 0, initialMaterial: 0,
    counts: Object.fromEntries(RULES.map(r => [r, 0])) as Record<Rule, number>, nullContacts: 0, events: [],
  };
  const add = (q: number, r: number): void => {
    s.circles.push({ id: s.nextId++, q, r, rot: 0, graph: motif(s), energy: INITIAL_ENERGY, integrity: MAX_INTEGRITY, reserve: INITIAL_RESERVE });
  };
  if (mode === "cluster") {
    add(0, 0);
    for (const [dq, dr] of DIRS) add(dq, dr);
  } else {
    const cells: [number, number][] = [];
    for (let q = -AREA_RADIUS; q <= AREA_RADIUS; q++) for (let r = -AREA_RADIUS; r <= AREA_RADIUS; r++) if (inArea(q, r)) cells.push([q, r]);
    for (let i = 0; i < SCATTER_COUNT && cells.length; i++) {
      const [cell] = cells.splice(random(s, cells.length), 1);
      add(cell![0], cell![1]);
    }
  }
  s.initialEnergy = energy(s);
  s.initialMaterial = material(s);
  return s;
}

/** Energy in the closed ledger: everything in circles plus heat, minus what the input has supplied. */
export function energy(s: State): number { return s.heat + s.circles.reduce((t, c) => t + c.energy, 0) - s.injected; }
/** Remaining input, or Infinity for an unlimited (capacity 0) reservoir. */
export function reservoirLeft(s: State): number { return s.capacity === 0 ? Infinity : Math.max(0, s.capacity - s.injected); }
export function material(s: State): number { return s.circles.reduce((t, c) => t + c.reserve + edgeCount(c.graph), 0); }
export function diagnostics(s: State): { energyError: number; materialError: number; bonded: number; chords: number } {
  const bondedIds = new Set(s.bonds.flatMap(b => [b.a, b.b]));
  return {
    energyError: energy(s) - s.initialEnergy, materialError: material(s) - s.initialMaterial,
    bonded: bondedIds.size, chords: s.circles.reduce((t, c) => t + edgeCount(c.graph), 0),
  };
}
export function bondsOf(s: State, id: number): Bond[] { return s.bonds.filter(b => b.a === id || b.b === id); }
/** HSL color: hue from geometry, saturation (shade) from integrity, lightness (tone) from energy. */
export function color(c: Circle): string {
  const hue = (edgeCount(c.graph) * 25 + c.rot * 5) % 360;
  const sat = 35 + (c.integrity / MAX_INTEGRITY) * 55;
  const light = 22 + Math.min(c.energy, 20) * 2.4;
  return `hsl(${hue} ${sat.toFixed(0)}% ${light.toFixed(0)}%)`;
}

type Proposal =
  | { kind: "pair"; a: number; b: number; dir: number; roll: number }
  | { kind: "self"; id: number; roll: number; pick: number };

export function step(s: State): void {
  s.tick++;
  const amount = Math.min(s.rate, reservoirLeft(s));
  if (amount > 0 && s.circles.length) {
    const c = s.circles[random(s, s.circles.length)]!;
    c.energy += amount; s.injected += amount;
  }
  // Immutable pre-step view: positions, bonds and graphs frozen before any change.
  const frozen = new Map(s.circles.map(c => [c.id, { ...c, graph: [...c.graph] as Graph }]));
  const frozenBonds = s.bonds.map(b => ({ ...b }));
  const occupancy = new Map(s.circles.map(c => [cellKey(c.q, c.r), c.id]));
  const bonded = new Set(s.bonds.map(b => key(b.a, b.b)));
  const proposals: Proposal[] = [];
  for (const c of s.circles) {
    for (let d = 0; d < 6; d++) {
      const other = occupancy.get(cellKey(c.q + DIRS[d]![0], c.r + DIRS[d]![1]));
      if (other !== undefined && other > c.id) proposals.push({ kind: "pair", a: c.id, b: other, dir: d, roll: random(s, 1024) });
    }
    proposals.push({ kind: "self", id: c.id, roll: random(s, 1024), pick: random(s, 1024) });
  }
  const live = new Map(s.circles.map(c => [c.id, c]));
  const breakBond = (a: number, b: number): void => { s.bonds = s.bonds.filter(x => key(x.a, x.b) !== key(a, b)); };
  const unsupported = (id: number): Bond[] => frozenBonds.filter(b => {
    if (b.a !== id && b.b !== id) return false;
    const me = frozen.get(id)!, other = frozen.get(b.a === id ? b.b : b.a)!;
    const d = directionTo(me, other);
    return d >= 0 && degree(me.graph, facingSite(d)) === 0;
  });

  // Phase 1: stress and fragmentation, evaluated from the frozen bonds and graphs.
  for (const c of s.circles) {
    const f = frozen.get(c.id)!;
    const weak = unsupported(c.id);
    const load = weak.length + Math.max(0, frozenBonds.filter(b => b.a === c.id || b.b === c.id).length - edgeCount(f.graph));
    if (load === 0) { c.integrity = Math.min(MAX_INTEGRITY, c.integrity + 1); continue; }
    c.integrity -= load;
    if (c.integrity > 0) {
      const target = weak[0];
      if (target && c.integrity <= MAX_INTEGRITY / 2 && s.bonds.some(b => key(b.a, b.b) === key(target.a, target.b))) {
        breakBond(target.a, target.b);
        event(s, c.id, "stressBreak", `bond ${target.a}-${target.b} broke under load ${load}`);
      }
      continue;
    }
    const lost = edgeCount(c.graph);
    c.reserve += lost; c.graph = emptyGraph(); c.integrity = MAX_INTEGRITY;
    s.bonds = s.bonds.filter(b => b.a !== c.id && b.b !== c.id);
    event(s, c.id, "fragment", `integrity collapsed; ${lost} chords shed and all bonds released`);
  }

  // Phase 2: pair rules in fixed (a, b) order using frozen facing geometry.
  for (const p of proposals) {
    if (p.kind !== "pair") continue;
    const a = live.get(p.a)!, b = live.get(p.b)!;
    const fa = frozen.get(p.a)!, fb = frozen.get(p.b)!;
    const da = degree(fa.graph, facingSite(p.dir)), db = degree(fb.graph, facingSite(opposite(p.dir)));
    const k = key(p.a, p.b);
    if (!bonded.has(k)) {
      if (da > 0 && db > 0 && p.roll < ((da + db) / 8) * 1024) {
        s.bonds.push({ a: p.a, b: p.b }); bonded.add(k);
        event(s, p.a, "adhere", `bonded with ${p.b} (facing degrees ${da}/${db})`);
      } else s.nullContacts++;
      continue;
    }
    if (!s.bonds.some(x => key(x.a, x.b) === k)) continue;
    if (Math.abs(fa.energy - fb.energy) >= 2) {
      const [from, to] = fa.energy > fb.energy ? [a, b] : [b, a];
      if (from.energy < 1) { s.nullContacts++; continue; }
      from.energy -= 1; to.energy += 1;
      event(s, from.id, "transfer", `passed 1 energy to ${to.id}`);
    } else if (((da === 0 || db === 0) && p.roll < 256) || p.roll < 8) {
      const payer = a.energy >= b.energy ? a : b;
      if (spend(s, payer, STEP_COST)) { breakBond(p.a, p.b); event(s, payer.id, "release", `released bond with ${payer === a ? p.b : p.a}`); }
      else s.nullContacts++;
    } else s.nullContacts++;
  }

  // Phase 3: one internal/motion action per circle, chosen from frozen state.
  for (const p of proposals) {
    if (p.kind !== "self") continue;
    const c = live.get(p.id)!;
    const f = frozen.get(p.id)!;
    const chords = edgeList(c.graph);
    const isBonded = bondsOf(s, c.id).length > 0;
    if (p.roll < 150) {
      if (c.energy < GROW_COST || c.reserve < 1 || chords.length >= MAX_CHORDS) continue;
      const absent: number[] = [];
      for (let i = 0; i < EDGES; i++) { const [x, y] = edgeSites(i); if (!hasEdge(c.graph, x, y)) absent.push(i); }
      const [x, y] = edgeSites(absent[p.pick % absent.length]!);
      spend(s, c, GROW_COST); c.reserve -= 1; setEdge(c.graph, x, y, true);
      event(s, c.id, "grow", `added chord ${x}-${y}`);
    } else if (p.roll < 250) {
      if (c.energy < STEP_COST || chords.length === 0) continue;
      const [x, y] = chords[p.pick % chords.length]!;
      spend(s, c, STEP_COST); c.reserve += 1; setEdge(c.graph, x, y, false);
      event(s, c.id, "prune", `removed chord ${x}-${y}`);
    } else if (p.roll < 450) {
      if (c.energy < STEP_COST || chords.length === 0) continue;
      const [x, y] = chords[p.pick % chords.length]!;
      const ny = (y + (p.pick & 512 ? 1 : SITES - 1)) % SITES;
      if (ny === x || hasEdge(c.graph, x, ny)) continue;
      spend(s, c, STEP_COST); setEdge(c.graph, x, y, false); setEdge(c.graph, x, ny, true);
      event(s, c.id, "rearrange", `moved chord ${x}-${y} to ${x}-${ny}`);
    } else if (p.roll < 550) {
      if (isBonded || c.energy < STEP_COST) continue;
      const dirs: number[] = [];
      for (let d = 0; d < 6; d++) if (occupancy.has(cellKey(f.q + DIRS[d]![0], f.r + DIRS[d]![1]))) dirs.push(d);
      if (!dirs.length || dirs.some(d => degree(c.graph, facingSite(d)) > 0)) continue;
      let k = 0;
      for (let t = 1; t < SITES && !k; t++) if (dirs.some(d => degree(rotateGraph(c.graph, t), facingSite(d)) > 0)) k = t;
      if (!k) continue;
      spend(s, c, STEP_COST); c.graph = rotateGraph(c.graph, k); c.rot = (c.rot + k) % SITES;
      event(s, c.id, "rotate", `rotated ${k * 30} degrees to face a neighbor`);
    } else if (p.roll < 750) {
      if (isBonded || c.energy < STEP_COST) continue;
      const [dq, dr] = DIRS[p.pick % 6]!;
      const nq = c.q + dq, nr = c.r + dr;
      if (!inArea(nq, nr) || occupancy.has(cellKey(nq, nr))) continue;
      spend(s, c, STEP_COST);
      occupancy.delete(cellKey(c.q, c.r)); c.q = nq; c.r = nr; occupancy.set(cellKey(nq, nr), c.id);
      event(s, c.id, "drift", `drifted to (${nq}, ${nr})`);
    }
  }
}

/** Controlled one-chord mutation: toggle chord a-b on a circle, paying the grow/prune cost. */
export function mutate(s: State, id: number, a: number, b: number): boolean {
  const c = s.circles.find(x => x.id === id);
  if (!c || a === b || a < 0 || b < 0 || a >= SITES || b >= SITES) return false;
  if (hasEdge(c.graph, a, b)) {
    if (!spend(s, c, STEP_COST)) return false;
    setEdge(c.graph, a, b, false); c.reserve += 1;
    event(s, id, "mutate", `operator removed chord ${a}-${b}`);
  } else {
    if (c.reserve < 1 || edgeCount(c.graph) >= MAX_CHORDS || !spend(s, c, GROW_COST)) return false;
    setEdge(c.graph, a, b, true); c.reserve -= 1;
    event(s, id, "mutate", `operator added chord ${a}-${b}`);
  }
  return true;
}

export function importSnapshot(text: string): State {
  const v: unknown = JSON.parse(text);
  const isInt = (x: unknown, min = -Infinity, max = Infinity): x is number => typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;
  if (!v || typeof v !== "object") throw new Error("Snapshot must be an object.");
  const o = v as Record<string, unknown>;
  if (o.version !== 1 || !isInt(o.seed, 0, 0xffffffff) || !isInt(o.rng, 1, 0xffffffff) || !isInt(o.tick, 0)) throw new Error("Bad header.");
  if (o.mode !== "cluster" && o.mode !== "scatter") throw new Error("Bad start mode.");
  if (!Array.isArray(o.circles) || !Array.isArray(o.bonds) || !Array.isArray(o.events) || o.circles.length > 400) throw new Error("Bad collections.");
  if (!isInt(o.nextId, 0) || !isInt(o.capacity, 0, MAX_CAPACITY) || !isInt(o.rate, 0, MAX_INPUT_RATE) || !isInt(o.injected, 0) || !isInt(o.heat, 0) || !isInt(o.initialEnergy, 0) || !isInt(o.initialMaterial, 0) || !isInt(o.nullContacts, 0)) throw new Error("Bad ledger.");
  if (o.capacity !== 0 && o.injected > o.capacity) throw new Error("Injected energy exceeds reservoir capacity.");
  const counts = o.counts as Record<string, unknown> | undefined;
  if (!counts || typeof counts !== "object" || RULES.some(r => !isInt(counts[r], 0))) throw new Error("Bad rule counts.");
  const ids = new Set<number>(), cells = new Set<number>();
  const circles: Circle[] = o.circles.map((raw: unknown) => {
    const c = raw as Record<string, unknown>;
    if (!isInt(c.id, 0) || ids.has(c.id) || !isInt(c.q) || !isInt(c.r) || !inArea(c.q, c.r) || cells.has(cellKey(c.q, c.r))) throw new Error("Bad circle placement.");
    if (!isInt(c.rot, 0, SITES - 1) || !isInt(c.energy, 0) || !isInt(c.integrity, 1, MAX_INTEGRITY) || !isInt(c.reserve, 0)) throw new Error("Bad circle state.");
    const g = c.graph;
    if (!Array.isArray(g) || g.length !== 3 || g.some(w => !isInt(w, 0, (1 << WORD_BITS) - 1))) throw new Error("Bad chord graph.");
    ids.add(c.id); cells.add(cellKey(c.q, c.r));
    return { id: c.id, q: c.q, r: c.r, rot: c.rot, graph: [g[0], g[1], g[2]] as Graph, energy: c.energy, integrity: c.integrity, reserve: c.reserve };
  });
  const byId = new Map(circles.map(c => [c.id, c]));
  const seen = new Set<string>();
  const bonds: Bond[] = o.bonds.map((raw: unknown) => {
    const b = raw as Record<string, unknown>;
    if (!isInt(b.a) || !isInt(b.b) || b.a === b.b || seen.has(key(b.a, b.b))) throw new Error("Bad bond.");
    const x = byId.get(b.a), y = byId.get(b.b);
    if (!x || !y || directionTo(x, y) < 0) throw new Error("Bond between non-adjacent circles.");
    seen.add(key(b.a, b.b));
    return { a: b.a, b: b.b };
  });
  const events: Event[] = o.events.slice(-200).map((raw: unknown) => {
    const e = raw as Record<string, unknown>;
    if (!isInt(e.tick, 0) || !isInt(e.circle, 0) || typeof e.text !== "string" || !RULES.includes(e.rule as Rule)) throw new Error("Bad event.");
    return { tick: e.tick, circle: e.circle, rule: e.rule as Rule, text: e.text.slice(0, 200) };
  });
  return {
    version: 1, seed: o.seed, rng: o.rng, tick: o.tick, mode: o.mode, circles, bonds, nextId: o.nextId,
    capacity: o.capacity, rate: o.rate, injected: o.injected, heat: o.heat, initialEnergy: o.initialEnergy, initialMaterial: o.initialMaterial,
    counts: Object.fromEntries(RULES.map(r => [r, counts[r] as number])) as Record<Rule, number>, nullContacts: o.nullContacts, events,
  };
}
