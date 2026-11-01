export interface CatalogEntry {
  /** Folder name under `data/projects`. */
  id: string;
  name: string;
  languages: string[];
  nodes: number;
  edges: number;
  generatedAt?: string;
  revision?: string;
  /** Made by an older parser: the server parses it again before serving it. */
  stale?: boolean;
  /** Being parsed again right now. */
  refreshing?: boolean;
}

export interface Catalog {
  projects: CatalogEntry[];
}

/** Case-insensitive match on the name, the languages and the revision. */
export function matchesQuery(entry: CatalogEntry, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [entry.name, entry.id, entry.revision ?? '', ...entry.languages].some((text) =>
    text.toLowerCase().includes(needle),
  );
}
