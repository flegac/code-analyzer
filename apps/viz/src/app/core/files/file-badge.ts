export interface FileBadge {
  label: string;
  color: string;
}

const BADGES: Record<string, FileBadge> = {
  rs: { label: 'rs', color: '#dea584' },
  py: { label: 'py', color: '#4b8bbe' },
  ipynb: { label: 'nb', color: '#f37726' },
  ts: { label: 'ts', color: '#3178c6' },
  tsx: { label: 'tsx', color: '#3178c6' },
  js: { label: 'js', color: '#f1e05a' },
  java: { label: 'jv', color: '#b07219' },
  c: { label: 'c', color: '#7a8fa6' },
  h: { label: 'h', color: '#7a8fa6' },
  cpp: { label: 'c++', color: '#f34b7d' },
  hpp: { label: 'h++', color: '#f34b7d' },
  glsl: { label: 'gl', color: '#5586a4' },
  slang: { label: 'sl', color: '#c678dd' },
  sql: { label: 'sql', color: '#e38c00' },
  yaml: { label: 'yml', color: '#cb4b4b' },
  yml: { label: 'yml', color: '#cb4b4b' },
  json: { label: '{}', color: '#cbcb41' },
  md: { label: 'md', color: '#519aba' },
};

const OTHER: FileBadge = { label: '·', color: '#8b949e' };

/** The small coloured tag a file shows in the tree, from its extension. */
export const badgeOf = (path: string): FileBadge => BADGES[path.split('.').pop()?.toLowerCase() ?? ''] ?? OTHER;
