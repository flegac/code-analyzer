export interface FileEntry {
  path: string;
  lang?: string;
}

export interface TreeNode {
  name: string;
  path: string;
  /** `null` for a file. */
  children: TreeNode[] | null;
}

/** Folders first, then files, each sorted by name; a folder holding a single folder is merged with it. */
export function buildTree(entries: readonly FileEntry[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] };
  for (const { path } of entries) {
    const parts = path.split('/').filter(Boolean);
    let folder = root;
    parts.forEach((name, index) => {
      const full = parts.slice(0, index + 1).join('/');
      const last = index === parts.length - 1;
      let next = folder.children?.find((child) => child.name === name);
      if (!next) {
        next = { name, path: full, children: last ? null : [] };
        folder.children?.push(next);
      }
      folder = next;
    });
  }
  return (root.children ?? []).map(compact).sort(byKind);
}

function compact(node: TreeNode): TreeNode {
  if (!node.children) return node;
  let current = node;
  while (current.children?.length === 1 && current.children[0].children) {
    const only = current.children[0];
    current = { name: `${current.name}/${only.name}`, path: only.path, children: only.children };
  }
  return { ...current, children: current.children!.map(compact).sort(byKind) };
}

function byKind(a: TreeNode, b: TreeNode): number {
  if ((a.children === null) !== (b.children === null)) return a.children === null ? 1 : -1;
  return a.name.localeCompare(b.name);
}

/** The files whose path holds every word of `query`, shortest paths first and at most `limit`. */
export function matchFiles(entries: readonly FileEntry[], query: string, limit = 200): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return entries
    .map(({ path }) => path)
    .filter((path) => words.every((word) => path.toLowerCase().includes(word)))
    .sort((a, b) => a.length - b.length || a.localeCompare(b))
    .slice(0, limit);
}

const EXTENSIONS: Record<string, string> = {
  py: 'python', ts: 'typescript', tsx: 'typescript', js: 'typescript', jsx: 'typescript', mjs: 'typescript',
  rs: 'rust', java: 'java', c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', hpp: 'cpp',
  glsl: 'glsl', slang: 'slang', sql: 'sql', yaml: 'yaml', yml: 'yaml',
};

/** The editor language of a file from its extension, `null` when the text needs no colours. */
export function languageOf(path: string): string | null {
  return EXTENSIONS[path.split('.').pop()?.toLowerCase() ?? ''] ?? null;
}
