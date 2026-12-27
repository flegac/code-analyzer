import type * as Monaco from 'monaco-editor';

export type MonacoApi = typeof Monaco;

let loading: Promise<MonacoApi> | null = null;

/** Monaco is heavy: it is fetched the first time an editor is opened, and shared after that. */
export function loadMonaco(): Promise<MonacoApi> {
  loading ??= Promise.all([import('./monaco-setup'), loadStyles()]).then(([module]) => module.default);
  return loading;
}

/** The build does not load the styles a lazy chunk imports: they are a bundle of their own (`angular.json`). */
function loadStyles(): Promise<void> {
  return new Promise((resolve) => {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'monaco.css' });
    link.onload = link.onerror = () => resolve();
    document.head.append(link);
  });
}
