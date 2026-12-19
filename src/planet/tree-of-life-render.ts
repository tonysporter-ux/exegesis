/**
 * Renders a @biology/tree-of-life TreeOfLife structure as inline SVG
 * markup -- a pure string builder, no DOM, following this project's
 * own small-inline-SVG convention (see gravity/view.ts's own
 * `<svg viewBox="0 0 100 100">` composite-dot legend) rather than
 * reaching for canvas or a charting library for what's fundamentally
 * a few dozen circles and lines.
 *
 * What this draws, and what it deliberately does NOT draw: every real
 * node and every real parent-child edge the tree-of-life module
 * handed it, with alive/dead and real persisted genetics (allele,
 * light metabolism) as honest per-node color/opacity cues -- and a
 * colored ring (one color per confirmed event, cycling through
 * DIVERGENCE_RING_COLORS) around ONLY the exact three organisms a
 * confirmed divergence names (mrca, organismA, organismB). It does
 * NOT draw a line connecting those three directly, because the MRCA
 * is frequently several real generations removed from either
 * descendant -- a direct line would misleadingly suggest a one-step
 * relationship that isn't real; the existing parent-child edges
 * already show the true, possibly-long path between them.
 */

import type { TreeOfLife, TreeNode } from "@biology/tree-of-life";

const COLUMN_SPACING = 70;
const ROW_SPACING = 32;
const MARGIN = 36;
const NODE_RADIUS = 7;

/** One real, distinguishable stroke color per compatibilityAllele
 * value, 0..COMPATIBILITY_ALLELE_SPACE_SIZE-1 -- sized at 6 (more than
 * @biology/lineage's real COMPATIBILITY_ALLELE_SPACE_SIZE of 4) so a
 * future change to that constant doesn't silently run out of colors;
 * unused entries are simply never indexed. */
const ALLELE_COLORS = ["#79c8ff", "#ffb347", "#c792ea", "#7fd9a0", "#ff8a80", "#f6e05e"];

/** Cycled, one per confirmed-event index, for the ring drawn around
 * that event's three named organisms -- deliberately a small, distinct
 * palette from ALLELE_COLORS so a divergence ring is never confused
 * with an allele-color ring on the same node. */
const DIVERGENCE_RING_COLORS = ["#ffcf4d", "#ff6b6b", "#4ddbff", "#b5ff4d"];

/** Defensive only -- every real value currently fed into `nodeTitle`
 * is a number or a closed string-literal union (CauseOfDeath), so
 * nothing today can actually carry `"`/`<`/`&` through it. Kept so a
 * future field added to `TreeNode` doesn't silently reopen this. */
function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function nodeFill(node: TreeNode): string {
  if (!node.alive) return "#3a465c"; // dead: muted, same for either cause -- distinguished in the tooltip text, not color, since this project has only two real causes and no invented third visual category
  return "#7fd9a0"; // alive: real, not cause-coded further
}

function nodeTitle(node: TreeNode): string {
  const parts = [`#${node.id}`, `generation ${node.generation}`];
  parts.push(node.alive ? "alive" : `dead (${node.causeOfDeath ?? "unknown"}, tick ${node.diedAtTick ?? "?"})`);
  if (node.parentIds) parts.push(`parents #${node.parentIds[0]}+#${node.parentIds[1]}`);
  if (node.compatibilityAllele !== undefined) parts.push(`allele ${node.compatibilityAllele}`);
  if (node.lightMetabolism !== undefined) parts.push(`light ${node.lightMetabolism.toFixed(2)}`);
  return parts.join(", ");
}

/**
 * Renders `tree` as a complete, self-contained `<svg>...</svg>`
 * string, sized from the tree's own real maxGeneration/maxSlot bounds
 * (no fixed canvas size this data might not fit, no invented padding
 * beyond MARGIN). Returns a minimal placeholder (no nodes) rather
 * than an empty/zero-sized SVG for an empty tree, so the surrounding
 * page layout never collapses to nothing.
 */
export function renderTreeOfLifeSvg(tree: TreeOfLife): string {
  if (tree.nodes.length === 0) {
    return `<svg viewBox="0 0 200 60" width="100%" height="60" role="img" aria-label="No organisms tracked yet"><text x="10" y="34" fill="#aab9ce" font-size="13">No organisms tracked yet.</text></svg>`;
  }

  const width = MARGIN * 2 + (tree.maxGeneration + 1) * COLUMN_SPACING;
  const height = MARGIN * 2 + (tree.maxSlot + 1) * ROW_SPACING;

  function cx(x: number): number { return MARGIN + x * COLUMN_SPACING; }
  function cy(y: number): number { return MARGIN + y * ROW_SPACING; }

  const byId = new Map(tree.nodes.map((n) => [n.id, n]));

  const edgeMarkup = tree.edges
    .map((edge) => {
      const parent = byId.get(edge.parentId);
      const child = byId.get(edge.childId);
      if (!parent || !child) return ""; // honestly skip rather than draw a line to a guessed position if ever inconsistent
      return `<line x1="${cx(parent.x)}" y1="${cy(parent.y)}" x2="${cx(child.x)}" y2="${cy(child.y)}" stroke="#425977" stroke-width="1.5" />`;
    })
    .join("");

  // One ring color per confirmed event, applied to exactly the three
  // real organisms that event names -- a node can accumulate more than
  // one ring (nested circles, slightly larger radius each) if it's
  // named by more than one confirmed event.
  const ringsByNodeId = new Map<number, string[]>();
  tree.divergences.forEach((divergence, index) => {
    const color = DIVERGENCE_RING_COLORS[index % DIVERGENCE_RING_COLORS.length]!;
    for (const id of [divergence.mrcaId, divergence.organismAId, divergence.organismBId]) {
      const existing = ringsByNodeId.get(id);
      if (existing) existing.push(color);
      else ringsByNodeId.set(id, [color]);
    }
  });

  const nodeMarkup = tree.nodes
    .map((node) => {
      const x = cx(node.x);
      const y = cy(node.y);
      const rings = ringsByNodeId.get(node.id) ?? [];
      const ringMarkup = rings
        .map((color, i) => `<circle cx="${x}" cy="${y}" r="${NODE_RADIUS + 3 + i * 3}" fill="none" stroke="${color}" stroke-width="2" />`)
        .join("");
      const alleleStroke = node.compatibilityAllele !== undefined ? ALLELE_COLORS[node.compatibilityAllele % ALLELE_COLORS.length] : "#aab9ce";
      const opacity = node.lightMetabolism !== undefined ? 0.5 + node.lightMetabolism * 0.5 : 1;
      return `${ringMarkup}<circle cx="${x}" cy="${y}" r="${NODE_RADIUS}" fill="${nodeFill(node)}" fill-opacity="${opacity.toFixed(2)}" stroke="${alleleStroke}" stroke-width="2"><title>${escapeAttr(nodeTitle(node))}</title></circle>`;
    })
    .join("");

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${Math.min(height, 520)}" role="img" aria-label="Tree of life: ${tree.nodes.length} organisms across ${tree.maxGeneration + 1} generations">${edgeMarkup}${nodeMarkup}</svg>`;
}
