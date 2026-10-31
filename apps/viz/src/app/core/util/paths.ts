const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The paths of `patch` that `base` has no setting for. */
export function unknownPaths(patch: object, base: object, prefix = ''): string[] {
  const known = base as Record<string, unknown>;
  return Object.entries(patch).flatMap(([key, value]) => {
    const path = `${prefix}${key}`;
    if (!(key in known)) return [path];
    return isObject(value) && isObject(known[key]) ? unknownPaths(value, known[key], `${path}.`) : [];
  });
}
