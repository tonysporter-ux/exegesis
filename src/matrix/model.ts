export const SIZE = 48;
export const MAX_PARTICLES = 240;
export const INTERACTION = [
  [2, 1, 3, 1],
  [1, 3, 1, 2],
  [3, 1, 2, 1],
  [1, 2, 1, 3],
] as const;

export type Particle = { id: number; x: number; y: number; kind: number; uptake: number; catalytic: number; transport: number };
export type Bond = { a: number; b: number };
export type Assembly = { id: number; members: number[] };
export type Event = { tick: number; assembly: number; text: string };
export type Candidate = {
  parent: number; child: number; since: number; baseline: number[]; activity: number[];
  last: { id: number; uptake: number; catalytic: number; transport: number }[];
  similarTicks: number; reported: boolean;
};
export type State = {
  version: 1; seed: number; rng: number; tick: number; seeded: boolean;
  particles: Particle[]; bonds: Bond[]; assemblies: Assembly[]; nextAssembly: number;
  bank: number; reservoir: number; heat: number; initialEnergy: number; initialMaterial: number;
  events: Event[]; candidates: Candidate[];
};

function random(s: State, n: number): number {
  let x = s.rng;
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  s.rng = x >>> 0;
  return s.rng % n;
}

function strength(a: Particle, b: Particle): number {
  return INTERACTION[a.kind]![b.kind]!;
}
function key(a: number, b: number): string { return a < b ? `${a},${b}` : `${b},${a}`; }
function adjacent(a: Particle, b: Particle): boolean { return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1; }
function event(s: State, assembly: number, text: string): void {
  s.events.push({ tick: s.tick, assembly, text });
  if (s.events.length > 100) s.events.shift();
}
function spend(s: State, amount: number): boolean {
  if (s.bank < amount) return false;
  s.bank -= amount;
  s.heat += amount;
  return true;
}

export function create(seed: number, seeded = true, resources = 160): State {
  const normalized = (seed >>> 0) || 1;
  const s: State = {
    version: 1, seed: seed >>> 0, rng: normalized, tick: 0, seeded, particles: [], bonds: [], assemblies: [], nextAssembly: 1,
    bank: 100, reservoir: 4000, heat: 0, initialEnergy: 0, initialMaterial: 0, events: [], candidates: [],
  };
  const occupied = new Set<number>();
  const add = (x: number, y: number, kind: number): void => {
    s.particles.push({ id: s.particles.length, x, y, kind, uptake: 0, catalytic: 0, transport: 0 });
    occupied.add(y * SIZE + x);
  };
  if (seeded) {
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) add(23 + x, 23 + y, (x + 2 * y) % 4);
    for (const a of s.particles) for (const b of s.particles) {
      if (a.id < b.id && adjacent(a, b)) s.bonds.push({ a: a.id, b: b.id });
    }
  }
  const count = Math.max(0, Math.min(MAX_PARTICLES - s.particles.length, Math.floor(resources)));
  while (s.particles.length < count + (seeded ? 9 : 0)) {
    const x = random(s, SIZE), y = random(s, SIZE);
    if (!occupied.has(y * SIZE + x)) add(x, y, random(s, 4));
  }
  s.initialMaterial = s.particles.length;
  s.initialEnergy = energy(s);
  refreshAssemblies(s, false);
  return s;
}

export function energy(s: State): number {
  return s.bank + s.reservoir + s.heat - s.bonds.reduce((sum, b) => sum + strength(s.particles[b.a]!, s.particles[b.b]!), 0);
}

export function diagnostics(s: State): { free: number; bound: number; bonds: number; assemblies: number; materialError: number; energyError: number } {
  const bound = new Set(s.bonds.flatMap(b => [b.a, b.b])).size;
  return { free: s.particles.length - bound, bound, bonds: s.bonds.length, assemblies: s.assemblies.filter(a => a.members.length > 1).length,
    materialError: s.particles.length - s.initialMaterial, energyError: energy(s) - s.initialEnergy };
}

export function metrics(s: State, assembly: Assembly): number[] {
  const ids = new Set(assembly.members);
  const size = assembly.members.length;
  const bonds = s.bonds.filter(b => ids.has(b.a) && ids.has(b.b)).length;
  const totals = assembly.members.reduce((v, id) => {
    const p = s.particles[id]!;
    v[0]! += p.uptake; v[1]! += p.catalytic; v[2]! += p.transport;
    return v;
  }, [0, 0, 0]);
  const age = Math.max(1, s.tick);
  return [totals[0]! / size / age, totals[1]! / size / age, bonds / size, totals[2]! / size / age];
}

function refreshAssemblies(s: State, track: boolean): void {
  const previous = s.assemblies;
  const parents = s.particles.map((_, i) => i);
  function root(i: number): number {
    while (parents[i] !== i) { parents[i] = parents[parents[i]!]!; i = parents[i]!; }
    return i;
  }
  for (const b of s.bonds) parents[root(b.a)] = root(b.b);
  const groups = new Map<number, number[]>();
  for (const p of s.particles) {
    const r = root(p.id);
    const group = groups.get(r) ?? [];
    group.push(p.id); groups.set(r, group);
  }
  const owner = new Map<number, Assembly>();
  for (const a of previous) for (const id of a.members) owner.set(id, a);
  const used = new Set<number>();
  const next: Assembly[] = [];
  const ordered = [...groups.values()].sort((a, b) => b.length - a.length || a[0]! - b[0]!);
  for (const members of ordered) {
    const overlaps = new Map<number, number>();
    for (const id of members) {
      const old = owner.get(id);
      if (old) overlaps.set(old.id, (overlaps.get(old.id) ?? 0) + 1);
    }
    const ranked = [...overlaps.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const inherited = ranked.find(([id]) => !used.has(id));
    const id = inherited?.[0] ?? s.nextAssembly++;
    used.add(id);
    next.push({ id, members });
  }
  s.assemblies = next;
  if (!track) return;
  for (const a of next) {
    const sources = new Set(a.members.map(id => owner.get(id)?.id).filter((id): id is number => id !== undefined));
    if (sources.size > 1) event(s, a.id, `Joined material from ${sources.size} prior components.`);
  }
  for (const old of previous) {
    if (old.members.length < 4) continue;
    const oldIds = new Set(old.members);
    const fragments = next.filter(a => a.members.length >= 2 && a.members.every(id => oldIds.has(id)));
    if (fragments.length < 2) continue;
    const retained = fragments.find(a => a.id === old.id);
    if (!retained) continue;
    for (const child of fragments) {
      if (child.id === retained.id) continue;
      const baseline = metrics(s, retained);
      const last = child.members.map(id => {
        const p = s.particles[id]!;
        return { id, uptake: p.uptake, catalytic: p.catalytic, transport: p.transport };
      });
      s.candidates.push({ parent: retained.id, child: child.id, since: s.tick, baseline, activity: [0, 0, 0], last, similarTicks: 0, reported: false });
      if (s.candidates.length > 100) s.candidates.shift();
      event(s, child.id, `Detached from assembly ${retained.id}; candidate only, not reproduction.`);
      event(s, retained.id, `Fragment ${child.id} detached.`);
    }
  }
  s.candidates = s.candidates.filter(c => next.some(a => a.id === c.child) && next.some(a => a.id === c.parent));
  for (const c of s.candidates) {
    if (c.reported || c.since === s.tick) continue;
    const child = next.find(a => a.id === c.child);
    const parent = next.find(a => a.id === c.parent);
    if (!child || !parent || child.members.length < 2 || parent.members.length < 2) { c.similarTicks = 0; continue; }
    const previousCounts = new Map(c.last.map(p => [p.id, p]));
    c.last = child.members.map(id => {
      const p = s.particles[id]!;
      const previous = previousCounts.get(id);
      if (previous) {
        c.activity[0]! += p.uptake - previous.uptake;
        c.activity[1]! += p.catalytic - previous.catalytic;
        c.activity[2]! += p.transport - previous.transport;
      }
      return { id, uptake: p.uptake, catalytic: p.catalytic, transport: p.transport };
    });
    const duration = s.tick - c.since;
    const current = [
      c.activity[0]! / child.members.length / duration,
      c.activity[1]! / child.members.length / duration,
      metrics(s, child)[2]!,
      c.activity[2]! / child.members.length / duration,
    ];
    const similar = current.every((v, i) => Math.abs(v - c.baseline[i]!) <= Math.max(0.1, c.baseline[i]! * 0.5));
    c.similarTicks = similar ? c.similarTicks + 1 : 0;
    if (c.activity.some(n => n > 0) && c.similarTicks >= 20) {
      c.reported = true;
      event(s, child.id, `Independent fragment retained similar measured activity for at least 20 ticks; propagation not established.`);
    }
  }
}

export function step(s: State): void {
  s.tick++;
  if (s.reservoir > 0) { s.reservoir--; s.bank++; }
  const occupied = new Map(s.particles.map(p => [p.y * SIZE + p.x, p.id]));
  const components = s.assemblies;
  for (let attempt = 0; attempt < Math.min(components.length, 96); attempt++) {
    const a = components[random(s, components.length)]!;
    const members = a.members.map(id => s.particles[id]!);
    const anchor = members[0]!;
    const mode = random(s, 5);
    const dx = [0, 1, 0, -1, 0][mode]!, dy = [-1, 0, 1, 0, 0][mode]!;
    const positions = members.map(p => mode === 4
      ? { x: anchor.x - (p.y - anchor.y), y: anchor.y + (p.x - anchor.x) }
      : { x: p.x + dx, y: p.y + dy });
    const ids = new Set(a.members);
    if (positions.some(p => p.x < 0 || p.y < 0 || p.x >= SIZE || p.y >= SIZE ||
      (occupied.has(p.y * SIZE + p.x) && !ids.has(occupied.get(p.y * SIZE + p.x)!)))) continue;
    if (!spend(s, 1)) continue;
    for (const p of members) occupied.delete(p.y * SIZE + p.x);
    members.forEach((p, i) => {
      p.x = positions[i]!.x; p.y = positions[i]!.y; p.transport++;
      occupied.set(p.y * SIZE + p.x, p.id);
    });
  }
  const bonds = new Set(s.bonds.map(b => key(b.a, b.b)));
  for (let attempt = 0; attempt < 96 && s.particles.length; attempt++) {
    const p = s.particles[random(s, s.particles.length)]!;
    const direction = random(s, 4);
    const x = p.x + [0, 1, 0, -1][direction]!, y = p.y + [-1, 0, 1, 0][direction]!;
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
    const other = occupied.get(y * SIZE + x);
    if (other === undefined) continue;
    const q = s.particles[other]!, k = key(p.id, q.id), affinity = strength(p, q);
    if (bonds.has(k)) {
      if (random(s, 64) === 0 && s.bank >= affinity) {
        s.bank -= affinity;
        s.bonds = s.bonds.filter(b => key(b.a, b.b) !== k);
        bonds.delete(k);
      }
    } else if (random(s, 4) < affinity) {
      const connected = new Set([p.id]);
      for (let changed = true; changed;) {
        changed = false;
        for (const edge of s.bonds) {
          if (connected.has(edge.a) && !connected.has(edge.b)) { connected.add(edge.b); changed = true; }
          if (connected.has(edge.b) && !connected.has(edge.a)) { connected.add(edge.a); changed = true; }
        }
      }
      s.bonds.push({ a: Math.min(p.id, q.id), b: Math.max(p.id, q.id) });
      s.bank += affinity;
      bonds.add(k);
      if (!connected.has(q.id)) { p.uptake++; q.uptake++; }
    }
  }
  // A local exchange is accepted only when its change in bond energy can be paid.
  for (let attempt = 0; attempt < 8 && s.bonds.length; attempt++) {
    const b = s.bonds[random(s, s.bonds.length)]!;
    const p = s.particles[b.a]!, q = s.particles[b.b]!;
    if (p.kind === q.kind) continue;
    const before = s.bonds.reduce((n, edge) => n + strength(s.particles[edge.a]!, s.particles[edge.b]!), 0);
    [p.kind, q.kind] = [q.kind, p.kind];
    const after = s.bonds.reduce((n, edge) => n + strength(s.particles[edge.a]!, s.particles[edge.b]!), 0);
    if (s.bank + after - before < 1) { [p.kind, q.kind] = [q.kind, p.kind]; continue; }
    s.bank += after - before;
    spend(s, 1);
    p.catalytic++; q.catalytic++;
  }
  refreshAssemblies(s, true);
}

export function mutate(s: State, id: number): boolean {
  const p = s.particles[id];
  if (!p) return false;
  const before = s.bonds.reduce((n, b) => n + strength(s.particles[b.a]!, s.particles[b.b]!), 0);
  const old = p.kind;
  p.kind = (p.kind + 1) % 4;
  const after = s.bonds.reduce((n, b) => n + strength(s.particles[b.a]!, s.particles[b.b]!), 0);
  if (s.bank + after - before < 0) { p.kind = old; return false; }
  s.bank += after - before;
  const assembly = s.assemblies.find(a => a.members.includes(id));
  if (assembly) event(s, assembly.id, `Symbol ${id} mutated ${old} → ${p.kind}.`);
  return true;
}

export function importSnapshot(text: string): State {
  if (text.length > 300_000) throw new Error("Snapshot is too large.");
  const s = JSON.parse(text) as State;
  const integer = (n: unknown, min: number, max: number): n is number =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
  const limit = 1_000_000_000;
  if (!s || s.version !== 1 || !integer(s.seed, 0, 0xffffffff) || !integer(s.rng, 1, 0xffffffff) ||
      !integer(s.tick, 0, limit) || typeof s.seeded !== "boolean" ||
      !integer(s.bank, 0, limit) || !integer(s.reservoir, 0, 4000) || !integer(s.heat, 0, limit) ||
      !integer(s.initialEnergy, -limit, limit) || !integer(s.initialMaterial, 0, MAX_PARTICLES) ||
      !integer(s.nextAssembly, 1, limit) || !Array.isArray(s.particles) || s.particles.length !== s.initialMaterial ||
      !Array.isArray(s.bonds) || s.bonds.length > MAX_PARTICLES * 2 ||
      !Array.isArray(s.assemblies) || s.assemblies.length > MAX_PARTICLES ||
      !Array.isArray(s.events) || s.events.length > 100 || !Array.isArray(s.candidates) || s.candidates.length > 100) {
    throw new Error("Invalid snapshot header.");
  }
  const positions = new Set<number>();
  s.particles.forEach((p, i) => {
    if (!p || p.id !== i || !integer(p.x, 0, SIZE - 1) || !integer(p.y, 0, SIZE - 1) ||
        !integer(p.kind, 0, 3) || !integer(p.uptake, 0, limit) || !integer(p.catalytic, 0, limit) ||
        !integer(p.transport, 0, limit) || positions.has(p.y * SIZE + p.x)) throw new Error("Invalid particle.");
    positions.add(p.y * SIZE + p.x);
  });
  const edges = new Set<string>();
  for (const b of s.bonds) {
    if (!b || !integer(b.a, 0, s.particles.length - 1) || !integer(b.b, 0, s.particles.length - 1) ||
        b.a >= b.b || edges.has(key(b.a, b.b)) || !adjacent(s.particles[b.a]!, s.particles[b.b]!)) throw new Error("Invalid bond.");
    edges.add(key(b.a, b.b));
  }
  const ids = new Set<number>(), members = new Set<number>();
  for (const a of s.assemblies) {
    if (!a || !integer(a.id, 1, s.nextAssembly - 1) || ids.has(a.id) ||
        !Array.isArray(a.members) || !a.members.length || a.members.length > s.particles.length) throw new Error("Invalid assembly.");
    ids.add(a.id);
    for (const id of a.members) {
      if (!integer(id, 0, s.particles.length - 1) || members.has(id)) throw new Error("Invalid assembly members.");
      members.add(id);
    }
    const reached = new Set([a.members[0]!]);
    for (let changed = true; changed;) {
      changed = false;
      for (const b of s.bonds) {
        if (reached.has(b.a) && !reached.has(b.b)) { reached.add(b.b); changed = true; }
        if (reached.has(b.b) && !reached.has(b.a)) { reached.add(b.a); changed = true; }
      }
    }
    if (reached.size !== a.members.length || a.members.some(id => !reached.has(id))) throw new Error("Invalid assembly connectivity.");
  }
  if (members.size !== s.particles.length || energy(s) !== s.initialEnergy) throw new Error("Snapshot conservation check failed.");
  for (const e of s.events) {
    if (!e || !integer(e.tick, 0, s.tick) || !integer(e.assembly, 1, s.nextAssembly - 1) ||
        typeof e.text !== "string" || e.text.length > 300) throw new Error("Invalid history.");
  }
  for (const c of s.candidates) {
    if (!c || !integer(c.parent, 1, s.nextAssembly - 1) || !integer(c.child, 1, s.nextAssembly - 1) ||
        c.parent === c.child || !ids.has(c.parent) || !ids.has(c.child) || !integer(c.since, 0, s.tick) ||
        !Array.isArray(c.activity) || c.activity.length !== 3 || c.activity.some(n => !integer(n, 0, limit)) ||
        !Array.isArray(c.last) || c.last.length > s.particles.length ||
        c.last.some(p => !p || !integer(p.id, 0, s.particles.length - 1) ||
          !integer(p.uptake, 0, s.particles[p.id]!.uptake) || !integer(p.catalytic, 0, s.particles[p.id]!.catalytic) ||
          !integer(p.transport, 0, s.particles[p.id]!.transport)) ||
        new Set(c.last.map(p => p.id)).size !== c.last.length ||
        !integer(c.similarTicks, 0, limit) || typeof c.reported !== "boolean" ||
        !Array.isArray(c.baseline) || c.baseline.length !== 4 ||
        c.baseline.some(n => typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > limit)) throw new Error("Invalid candidate.");
  }
  return s;
}
