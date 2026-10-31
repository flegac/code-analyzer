import type { DeepPartial } from './deep-merge';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What `value` changes compared to `base`: the nested entries that differ, `undefined` when none. */
export function diffFrom<T extends object>(value: T, base: T): DeepPartial<T> | undefined {
  const changes: Record<string, unknown> = {};
  for (const [key, current] of Object.entries(value)) {
    const original = (base as Record<string, unknown>)[key];
    if (isPlainObject(current) && isPlainObject(original)) {
      const nested = diffFrom(current, original);
      if (nested) changes[key] = nested;
    } else if (JSON.stringify(current) !== JSON.stringify(original)) {
      changes[key] = current;
    }
  }
  return Object.keys(changes).length > 0 ? (changes as DeepPartial<T>) : undefined;
}
