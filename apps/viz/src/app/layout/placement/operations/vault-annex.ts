/**
 * The annex of a Data Vault view: the tables that stand in no layer of the vault, a box per schema, in bands under the
 * layers. Each box spans the layers it is linked to, and boxes that do not overlap share a band.
 */

import type { Point } from '../../clusters/operations/cluster-bounds';
import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { ANNEX_LAYER, VAULT_LAYER_ATTRIBUTE, annexBlockId, isAnnexBlock } from '../../../graph/model/vault';
import { cardSize } from './place-tables';
import { cardOfNodes } from './vault-components';

/** A stretch of the row of layers, from its left edge to its right one. */
export interface Span {
  left: number;
  right: number;
}

/** Room left for rounding when two boxes are tested for overlap. */
const EPSILON = 1e-6;

/**
 * The box of each table of a vault view: the layer it stands in, or, for a table of the annex in a schema, the box of
 * that schema (see `annexBlockId`). `schemas` gives the schema of the tables (see `schemasOf`).
 */
export function vaultBlocksOf(graph: CodeGraph, schemas: ReadonlyMap<string, string>): Map<string, string> {
  const blocks = new Map<string, string>();
  for (const node of graph.nodes) {
    const layer = node.attrs?.[VAULT_LAYER_ATTRIBUTE];
    if (typeof layer !== 'string') continue;
    const schema = schemas.get(node.id);
    blocks.set(node.id, layer === ANNEX_LAYER && schema !== undefined ? annexBlockId(schema) : layer);
  }
  return blocks;
}

/**
 * The stretch of the row each box of the annex spans: from the left edge of the leftmost layer it is linked to, to
 * the right edge of the rightmost one. A box linked to no layer gets no span (it spans the whole row).
 */
export function annexSpans(graph: CodeGraph, blockOf: ReadonlyMap<string, string>, layers: ReadonlyMap<string, Span>): Map<string, Span> {
  const owner = cardOfNodes(graph);
  const spans = new Map<string, Span>();
  for (const edge of graph.edges) {
    const [from, to] = [blockOf.get(owner.get(edge.source) ?? edge.source), blockOf.get(owner.get(edge.target) ?? edge.target)];
    if (from === undefined || to === undefined || from === to) continue;
    for (const [annex, layer] of [[from, to], [to, from]] as const) {
      const reached = layers.get(layer);
      if (!isAnnexBlock(annex) || !reached) continue;
      const span = spans.get(annex);
      spans.set(annex, span ? { left: Math.min(span.left, reached.left), right: Math.max(span.right, reached.right) } : { ...reached });
    }
  }
  return spans;
}

/**
 * Where each table of a box of the annex wants to be along the row: the mean X of the tables of the layers it is linked
 * to, as they will be drawn (`placed`). A table linked to none is absent.
 */
export function annexAims(graph: CodeGraph, here: ReadonlySet<string>, placed: (id: string) => number | undefined): Map<string, number> {
  const owner = cardOfNodes(graph);
  const sums = new Map<string, { total: number; count: number }>();
  for (const edge of graph.edges) {
    const [source, target] = [owner.get(edge.source) ?? edge.source, owner.get(edge.target) ?? edge.target];
    if (source === target || here.has(source) === here.has(target)) continue;
    const [inside, outside] = here.has(source) ? [source, target] : [target, source];
    const x = placed(outside);
    if (x === undefined) continue;
    const sum = sums.get(inside) ?? { total: 0, count: 0 };
    sums.set(inside, { total: sum.total + x, count: sum.count + 1 });
  }
  return new Map([...sums].map(([id, { total, count }]) => [id, total / count] as const));
}

/**
 * The tables of a box of the annex in rows no wider than `width`, in the order of what they lead to (`aims`, the others
 * after them, by name): the links climb to the layers above without crossing the cards. Each row is centred, and the
 * rows are centred on the origin.
 */
export function wrapAnnex(nodes: readonly CodeNode[], aims: ReadonlyMap<string, number>, width: number, unit: number, gap: number): Map<string, Point> {
  const ordered = [...nodes].sort((a, b) => {
    const [x, y] = [aims.get(a.id), aims.get(b.id)];
    if (x !== undefined && y !== undefined && x !== y) return x - y;
    if ((x === undefined) !== (y === undefined)) return x === undefined ? 1 : -1;
    return a.id.localeCompare(b.id);
  });
  const rows: { cards: { id: string; width: number; height: number }[]; width: number; height: number }[] = [];
  for (const node of ordered) {
    const size = cardSize(node, unit);
    const row = rows[rows.length - 1];
    if (row && row.width + gap + size.width <= width + EPSILON) {
      row.cards.push({ id: node.id, ...size });
      row.width += gap + size.width;
      row.height = Math.max(row.height, size.height);
    } else rows.push({ cards: [{ id: node.id, ...size }], width: size.width, height: size.height });
  }
  const positions = new Map<string, Point>();
  let top = (rows.reduce((sum, row) => sum + row.height, 0) + gap * Math.max(0, rows.length - 1)) / 2;
  for (const row of rows) {
    let left = -row.width / 2;
    for (const card of row.cards) {
      positions.set(card.id, { x: left + card.width / 2, y: top - row.height / 2, z: 0 });
      left += card.width + gap;
    }
    top -= row.height + gap;
  }
  return positions;
}

/**
 * The band each box of the annex stands in, 0 the highest, nearest the layers. The boxes spanning the fewest layers
 * (`layers`) are set first, so they stand the highest: their links have the least way to go. A box goes in the first
 * band where it overlaps no other box (`gap` kept between them), so that boxes under different layers share a band and
 * the annex takes little height.
 */
export function packBands(boxes: readonly ({ id: string; layers: number } & Span)[], gap: number): Map<string, number> {
  const sorted = [...boxes].sort((a, b) => a.layers - b.layers || a.right - a.left - (b.right - b.left) || a.left - b.left || a.id.localeCompare(b.id));
  const bands: Span[][] = [];
  const bandOf = new Map<string, number>();
  const clear = (taken: readonly Span[], box: Span): boolean => taken.every((other) => box.left >= other.right + gap - EPSILON || box.right <= other.left - gap + EPSILON);
  for (const box of sorted) {
    let band = bands.findIndex((taken) => clear(taken, box));
    if (band < 0) band = bands.push([]) - 1;
    bands[band].push(box);
    bandOf.set(box.id, band);
  }
  return bandOf;
}

/** How many of the layers (`layers`) a box spanning `span` lies under: those whose middle it covers. */
export const layersUnder = (span: Span, layers: Iterable<Span>): number =>
  [...layers].filter((layer) => (layer.left + layer.right) / 2 >= span.left - EPSILON && (layer.left + layer.right) / 2 <= span.right + EPSILON).length;
