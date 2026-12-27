import type { Point } from '../../clusters/operations/cluster-bounds';
import type { CodeGraph } from '../../../graph/model/code-graph';

/** A short fingerprint of everything in a graph a placement depends on: its nodes, their attributes, its edges. */
export function graphHash(graph: CodeGraph): string {
  // FNV-1a, two lanes of 32 bits: collisions between the few graphs a project shows are out of the question
  let [a, b] = [0x811c9dc5, 0x01000193 ^ 0x5bd1e995];
  const feed = (text: string) => {
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      a = Math.imul(a ^ code, 0x01000193);
      b = Math.imul(b ^ code, 0x5bd1e995) ^ (b >>> 15);
    }
  };
  feed(JSON.stringify(graph.nodes));
  feed('\u0000');
  feed(JSON.stringify(graph.edges));
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}-${graph.nodes.length}-${graph.edges.length}`;
}

/** Whether a node stands more than `tolerance` away from where it stood, or one stands in only one of them. */
export function moved(before: ReadonlyMap<string, Point>, after: ReadonlyMap<string, Point>, tolerance: number): boolean {
  if (before.size !== after.size) return true;
  for (const [id, at] of after) {
    const was = before.get(id);
    if (!was || Math.abs(was.x - at.x) > tolerance || Math.abs(was.y - at.y) > tolerance || Math.abs(was.z - at.z) > tolerance) return true;
  }
  return false;
}
