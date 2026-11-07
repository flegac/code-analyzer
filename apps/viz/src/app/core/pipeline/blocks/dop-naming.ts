/** Names for the new types. */

import { unusedData, type Usage } from './dop-usage';

export const simpleName = (id: string): string => id.split(/[/:.]/).pop() ?? id;

/** Words of an identifier: snake_case, camelCase and PascalCase alike, lowercased. */
export function tokens(name: string): string[] {
  const words: string[] = [];
  let current = '';
  let previousLower = false;
  for (const character of name) {
    const alphanumeric = /\p{L}|\p{N}/u.test(character);
    if (!alphanumeric) {
      if (current) words.push(current);
      current = '';
      previousLower = false;
      continue;
    }
    const upper = character !== character.toLowerCase();
    if (upper && previousLower && current) {
      words.push(current);
      current = '';
    }
    previousLower = (character === character.toLowerCase() && character !== character.toUpperCase()) || /\p{N}/u.test(character);
    current += character.toLowerCase();
  }
  if (current) words.push(current);
  return words;
}

export const pascal = (words: readonly string[]): string =>
  words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('');

export function baseName(usage: Usage, before: readonly number[], data: readonly number[], spread: Map<number, Set<number>>): string {
  const frequency = new Map<string, number>();
  for (const d of data) {
    for (const word of tokens(simpleName(usage.data[d]))) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  const top = [...frequency]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1))
    .slice(0, 2)
    .map(([word]) => word);

  const origin = new Map<number, number>();
  for (const d of data) origin.set(before[d], (origin.get(before[d]) ?? 0) + 1);
  let dominant: [number, number] | null = null;
  for (const [old, count] of origin) {
    if (dominant === null || count > dominant[1] || (count === dominant[1] && old < dominant[0])) dominant = [old, count];
  }
  if (dominant === null || dominant[1] * 5 < data.length * 3) {
    return top.length > 0 ? `${pascal(top)}Data` : 'Group';
  }

  const [old, count] = dominant;
  const sample = data.find((d) => before[d] === old);
  const ownerName = sample === undefined ? '' : pascal(tokens(simpleName(usage.currentGroup[sample])));
  const owner = ownerName || 'Group';
  const whole = spread.get(old)?.size === 1 && count === data.length;
  return whole ? owner : `${owner}${pascal(top)}`;
}

export function groupNames(usage: Usage, before: readonly number[], after: readonly number[]): Map<number, string> {
  const members = new Map<number, number[]>();
  after.forEach((group, data) => members.set(group, [...(members.get(group) ?? []), data]));
  const spread = new Map<number, Set<number>>();
  before.forEach((old, data) => spread.set(old, (spread.get(old) ?? new Set<number>()).add(after[data])));
  const unused = new Set(unusedData(usage));

  const taken = new Set<string>();
  const names = new Map<number, string>();
  for (const [group, data] of [...members].sort((a, b) => a[0] - b[0])) {
    const base = data.every((d) => unused.has(d)) ? 'Unused' : baseName(usage, before, data, spread);
    let name = base;
    for (let suffix = 2; taken.has(name); suffix++) name = `${base}${suffix}`;
    taken.add(name);
    names.set(group, name);
  }
  return names;
}
