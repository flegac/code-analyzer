import type * as Monaco from 'monaco-editor';

export type MonacoApi = typeof Monaco;

let loading: Promise<MonacoApi> | null = null;

/** Monaco is heavy: it is fetched the first time an editor is opened, and shared after that. */
export function loadMonaco(): Promise<MonacoApi> {
  loading ??= import('./monaco-setup').then((module) => module.default);
  return loading;
}
