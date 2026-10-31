/** The ids selected after a click on row `index` of `ids`: plain replaces, `toggle` adds or removes, `range` extends from the anchor. */
export function clickSelection(
  ids: readonly string[],
  current: ReadonlySet<string>,
  index: number,
  anchor: number | null,
  mode: 'replace' | 'toggle' | 'range',
): Set<string> {
  const id = ids[index];
  if (id === undefined) return new Set(current);
  if (mode === 'toggle') {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }
  if (mode === 'range' && anchor !== null) {
    const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
    return new Set([...current, ...ids.slice(from, to + 1)]);
  }
  return new Set([id]);
}

/** Selects all of `ids` when some are missing from the selection, else takes them out of it. */
export function toggleAll(ids: readonly string[], current: ReadonlySet<string>): Set<string> {
  const all = ids.every((id) => current.has(id));
  const next = new Set(current);
  for (const id of ids) {
    if (all) next.delete(id);
    else next.add(id);
  }
  return next;
}
