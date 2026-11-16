/** The keys a table holds towards other tables, kept on its card so that each link starts from the row of its key. */

export interface TableKey {
  /** The table referred to. */
  target: string;
  /** The columns of the key, in the table holding it. */
  columns: readonly string[];
  /** Read from the names of the columns: the database declares no such constraint. */
  inferred: boolean;
}

/** The attribute of a table card listing its keys. */
export const KEY_TARGETS = 'keyTargets';

// control characters: names of tables and columns may hold anything printable
const ENTRY = '\u001e';
const FIELD = '\u001f';
const COLUMN = '\u001d';

export const encodeKeys = (keys: readonly TableKey[]): string =>
  keys.map(({ target, columns, inferred }) => [target, inferred ? 'inferred' : 'declared', columns.join(COLUMN)].join(FIELD)).join(ENTRY);

export function decodeKeys(text: string | null | undefined): TableKey[] {
  if (!text) return [];
  return text.split(ENTRY).flatMap((entry) => {
    const [target, origin, columns] = entry.split(FIELD);
    return target && columns ? [{ target, columns: columns.split(COLUMN), inferred: origin === 'inferred' }] : [];
  });
}

/** The key of `keys` leading to `target`, a declared one first. */
export const keyTowards = (keys: readonly TableKey[], target: string): TableKey | undefined =>
  keys.find((key) => key.target === target && !key.inferred) ?? keys.find((key) => key.target === target);
