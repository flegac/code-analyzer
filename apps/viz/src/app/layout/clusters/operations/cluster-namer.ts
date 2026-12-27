import { nameClusters } from './cluster-names';

const NONE: ReadonlyMap<string, string> = new Map();

/**
 * Names the clusters that are only a number. The names depend on the groups alone: the same groups always give the
 * same names, whatever was named before. Naming is dear, so the last result is kept for the same groups.
 */
export class ClusterNamer {
  private last: { signature: string; names: ReadonlyMap<string, string> } | null = null;

  /** The ids inside each group, by group. */
  of(groups: ReadonlyMap<string, readonly string[]>): ReadonlyMap<string, string> {
    if (groups.size === 0) return NONE;
    const signature = [...groups].map(([key, ids]) => `${key}:${ids.length}:${ids[0]}`).join('|');
    if (this.last?.signature !== signature) this.last = { signature, names: nameClusters(groups) };
    return this.last.names;
  }
}
