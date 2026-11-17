const EXTENSIONS: Record<string, string> = {
  py: 'python', ts: 'typescript', tsx: 'typescript', js: 'typescript', jsx: 'typescript', mjs: 'typescript',
  rs: 'rust', java: 'java', c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', hpp: 'cpp',
  glsl: 'glsl', slang: 'slang', sql: 'sql', yaml: 'yaml', yml: 'yaml',
};

/** The editor language of a file from its extension, `null` when the text needs no colours. */
export function languageOf(path: string): string | null {
  return EXTENSIONS[path.split('.').pop()?.toLowerCase() ?? ''] ?? null;
}
