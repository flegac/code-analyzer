/** The room kept between the clusters of a cluster grows with their size: a gap that suits ten nodes is lost between hundreds. */

/** Mean radius, in node radii, up to which the gap between clusters is the one asked for. */
export const ROOMY_RADIUS = 10;

/** The gap never grows past this many times the one asked for. */
export const MAX_ROOM_GROWTH = 4;

/** Nor past this share of the mean radius: between big spheres a wide gap only makes the sphere around them empty. */
export const MAX_ROOM_SHARE = 0.12;

export function roomBetween(radii: readonly number[], gap: number, unit: number): number {
  if (radii.length < 2) return gap;
  const mean = radii.reduce((sum, radius) => sum + radius, 0) / radii.length;
  const grown = gap * Math.min(MAX_ROOM_GROWTH, Math.max(1, mean / (ROOMY_RADIUS * unit)));
  return Math.max(gap, Math.min(grown, MAX_ROOM_SHARE * mean));
}
