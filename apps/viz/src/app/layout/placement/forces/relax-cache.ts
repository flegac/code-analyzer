import { type RelaxLink, relaxOnSphere } from './sphere-relax';

/** Layouts kept: one per system of the last few placements. */
const KEPT = 256;
const known = new Map<string, Float64Array>();

/**
 * `relaxOnSphere` from the spread `directions`, kept for the same nodes (`ids`, in order), layers (`groups`) and links:
 * the directions do not depend on the radii, so a change of spacing finds them again instead of working them out.
 */
export function relaxedOnSphere(directions: Float64Array, groups: readonly number[], links: readonly RelaxLink[], ids: readonly string[]): Float64Array {
  const key = `${ids.join('\u0000')}|${groups.join(',')}|${links.map(({ a, b, weight }) => `${a},${b},${weight}`).join(';')}`;
  const found = known.get(key);
  if (found) {
    known.delete(key);
    known.set(key, found);
    return found;
  }
  const relaxed = directions.slice();
  relaxOnSphere(relaxed, groups, links);
  known.set(key, relaxed);
  if (known.size > KEPT) known.delete(known.keys().next().value!);
  return relaxed;
}
