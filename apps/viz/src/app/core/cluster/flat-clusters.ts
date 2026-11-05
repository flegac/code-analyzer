/** Whether the sub-clusters of a cluster, or of a project box, are laid out in one plane; unset, the global setting decides. */
export type FlatOverrides = Readonly<Record<string, boolean>>;

/** The key of a project box among the clusters. */
export const projectFlatKey = (project: string): string => `project:${project}`;

export const isFlat = (overrides: FlatOverrides | undefined, key: string, fallback: boolean): boolean => overrides?.[key] ?? fallback;

export const withFlat = (overrides: FlatOverrides | undefined, key: string, flat: boolean): FlatOverrides => ({ ...overrides, [key]: flat });
