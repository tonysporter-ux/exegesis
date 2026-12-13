/**
 * IAS — origin-field generation ("big bang" layer).
 *
 * Produces the pre-physical substrate every other layer individuates
 * out of. The method ("Lala", for the lava-lamp process-ontology
 * design): generate several continuous tendency channels across a
 * grid, then compute where those channels mutually reinforce each
 * other ("friction"). Where friction is high and spatially connected,
 * that region individuates into a discrete glob — a node that biology,
 * CAF domains, etc. get posited against. Nothing is placed by fixed
 * category; everything discrete comes out of where the continuous
 * fields agree with each other.
 *
 * Open design questions not yet addressed here (see project notes):
 * - overlaying additional "coloured cloud" systems (hydraulic,
 *   chemical, dark-matter-analogue) on top of this base field
 * - how a telos ("any world with competing theories") should bias
 *   underdetermined features without hard-scripting toward sapience
 */

import type { RngStream } from "@core/rng";
import type {
  FieldChannelName,
  IndividuatedGlob,
  OriginField,
  WorldId,
} from "@core/types";
import { createValueNoise2D, sampleFractal } from "./noise";

const CHANNELS: readonly FieldChannelName[] = [
  "density",
  "energy",
  "cohesion",
  "volatility",
];

/** Friction above this threshold is considered part of a glob. Chosen
 * empirically (see ias/index.test.ts) to produce a handful of globs
 * per world at the default resolution, not zero and not "everything". */
const FRICTION_THRESHOLD = 0.08;

export interface GenerateOriginFieldOptions {
  readonly world: WorldId;
  readonly rng: RngStream;
  /** Channel grids are resolution x resolution cells. */
  readonly resolution?: number;
}

export function generateOriginField(
  options: GenerateOriginFieldOptions,
): OriginField {
  const resolution = options.resolution ?? 32;
  const channels = {} as Record<FieldChannelName, Float64Array>;

  for (const channel of CHANNELS) {
    const channelRng = options.rng.child(`ias:channel:${channel}`);
    const noise = createValueNoise2D(channelRng);
    const grid = new Float64Array(resolution * resolution);
    for (let y = 0; y < resolution; y++) {
      for (let x = 0; x < resolution; x++) {
        grid[y * resolution + x] = sampleFractal(noise, x, y);
      }
    }
    channels[channel] = grid;
  }

  const globs = individuateGlobs(channels, resolution);

  return { world: options.world, resolution, channels, globs };
}

function channelAt(
  channels: Record<FieldChannelName, Float64Array>,
  channel: FieldChannelName,
  index: number,
): number {
  return channels[channel][index] ?? 0;
}

/**
 * Computes a per-cell friction scalar from how strongly every pair of
 * channels agrees in sign and magnitude at that cell, then flood-fills
 * connected above-threshold regions into IndividuatedGlob records.
 */
function individuateGlobs(
  channels: Record<FieldChannelName, Float64Array>,
  resolution: number,
): IndividuatedGlob[] {
  const size = resolution * resolution;
  const friction = new Float64Array(size);
  let pairCount = 0;
  for (let a = 0; a < CHANNELS.length; a++) {
    for (let b = a + 1; b < CHANNELS.length; b++) {
      pairCount++;
    }
  }

  for (let i = 0; i < size; i++) {
    let reinforcement = 0;
    for (let a = 0; a < CHANNELS.length; a++) {
      for (let b = a + 1; b < CHANNELS.length; b++) {
        const channelA = CHANNELS[a];
        const channelB = CHANNELS[b];
        if (channelA === undefined || channelB === undefined) continue;
        const va = channelAt(channels, channelA, i);
        const vb = channelAt(channels, channelB, i);
        reinforcement += va * vb; // agreeing sign -> positive contribution
      }
    }
    friction[i] = pairCount === 0 ? 0 : reinforcement / pairCount;
  }

  const visited = new Uint8Array(size);
  const globs: IndividuatedGlob[] = [];
  let nextId = 0;

  for (let start = 0; start < size; start++) {
    if (visited[start] === 1) continue;
    if ((friction[start] ?? 0) < FRICTION_THRESHOLD) continue;

    const cells = floodFillRegion(friction, visited, resolution, start);
    if (cells.length === 0) continue;

    globs.push(summarizeGlob(nextId++, cells, channels, friction, resolution));
  }

  return globs;
}

function floodFillRegion(
  friction: Float64Array,
  visited: Uint8Array,
  resolution: number,
  start: number,
): number[] {
  const stack: number[] = [start];
  visited[start] = 1;
  const cells: number[] = [];

  while (stack.length > 0) {
    const cell = stack.pop();
    if (cell === undefined) break;
    cells.push(cell);

    const x = cell % resolution;
    const y = Math.floor(cell / resolution);
    const neighbors: ReadonlyArray<readonly [number, number]> = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];

    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= resolution || ny >= resolution) continue;
      const ni = ny * resolution + nx;
      if (visited[ni] === 1) continue;
      if ((friction[ni] ?? 0) < FRICTION_THRESHOLD) continue;
      visited[ni] = 1;
      stack.push(ni);
    }
  }

  return cells;
}

function summarizeGlob(
  id: number,
  cells: readonly number[],
  channels: Record<FieldChannelName, Float64Array>,
  friction: Float64Array,
  resolution: number,
): IndividuatedGlob {
  let sumX = 0;
  let sumY = 0;
  let sumFriction = 0;
  let sumSquaredFriction = 0;
  const channelTotals: Record<FieldChannelName, number> = {
    density: 0,
    energy: 0,
    cohesion: 0,
    volatility: 0,
  };

  for (const cell of cells) {
    const x = cell % resolution;
    const y = Math.floor(cell / resolution);
    sumX += x;
    sumY += y;
    const f = friction[cell] ?? 0;
    sumFriction += f;
    sumSquaredFriction += f * f;
    for (const channel of CHANNELS) {
      channelTotals[channel] += channelAt(channels, channel, cell);
    }
  }

  const n = cells.length;
  const meanFriction = sumFriction / n;
  const variance = Math.max(0, sumSquaredFriction / n - meanFriction * meanFriction);
  const stability = 1 / (1 + variance);

  let dominantChannel: FieldChannelName = CHANNELS[0] ?? "density";
  let dominantMagnitude = -Infinity;
  for (const channel of CHANNELS) {
    const magnitude = Math.abs(channelTotals[channel]);
    if (magnitude > dominantMagnitude) {
      dominantMagnitude = magnitude;
      dominantChannel = channel;
    }
  }

  return {
    id,
    centroidX: sumX / n,
    centroidY: sumY / n,
    size: n,
    dominantChannel,
    stability,
  };
}
