import type * as Monaco from 'monaco-editor';

import { type MonacoApi, loadMonaco } from './monaco-loader';

export type EditorLanguage = 'python' | 'typescript' | 'rust' | 'java' | 'cpp' | 'glsl' | 'slang' | 'sql' | 'yaml';

/** The lines (one-based, both included) put forward in the file. */
export interface LineRange {
  from: number;
  to: number;
}

const MONACO_LANGUAGE: Record<EditorLanguage, string> = {
  python: 'python',
  typescript: 'typescript',
  rust: 'rust',
  java: 'java',
  cpp: 'cpp',
  glsl: 'cpp',
  slang: 'cpp',
  sql: 'sql',
  yaml: 'yaml',
};

const fileUri = (monaco: MonacoApi, path: string) => monaco.Uri.from({ scheme: 'file', path: `/${path}` });

/** Drops what is kept of a file once its tab is closed: its model, with the undo history, and its cursor. */
export async function forgetFile(path: string): Promise<void> {
  const monaco = await loadMonaco();
  CodeEditor.viewStates.delete(path);
  monaco.editor.getModel(fileUri(monaco, path))?.dispose();
}

/**
 * A code viewer (Monaco, read only) on one file at a time: the model of a file outlives the editor, so that the file
 * keeps its cursor and its scroll while another tab is shown. Search, folding, minimap and the rest come with Monaco.
 */
export class CodeEditor {
  static readonly viewStates = new Map<string, Monaco.editor.ICodeEditorViewState | null>();
  private readonly focused: Monaco.editor.IEditorDecorationsCollection;
  private path: string | null = null;

  private constructor(
    private readonly monaco: MonacoApi,
    private readonly editor: Monaco.editor.IStandaloneCodeEditor,
  ) {
    this.focused = editor.createDecorationsCollection();
  }

  static async create(parent: HTMLElement): Promise<CodeEditor> {
    const monaco = await loadMonaco();
    const editor = monaco.editor.create(parent, {
      model: null,
      readOnly: true,
      domReadOnly: true,
      theme: 'vs-dark',
      automaticLayout: true,
      fontSize: 12,
      fontFamily: 'ui-monospace, Consolas, monospace',
      minimap: { enabled: true },
      scrollBeyondLastLine: false,
      glyphMargin: false,
      renderWhitespace: 'selection',
      stickyScroll: { enabled: true },
    });
    return new CodeEditor(monaco, editor);
  }

  /** Shows a file: its model is made the first time, and its text follows `text` when that was changed from outside. */
  open(path: string, text: string, language: EditorLanguage): void {
    const { monaco, editor } = this;
    const uri = fileUri(monaco, path);
    let model = monaco.editor.getModel(uri);
    if (!model) model = monaco.editor.createModel(text, MONACO_LANGUAGE[language], uri);
    else monaco.editor.setModelLanguage(model, MONACO_LANGUAGE[language]);
    if (this.path !== path) {
      if (this.path !== null) CodeEditor.viewStates.set(this.path, editor.saveViewState());
      editor.setModel(model);
      const state = CodeEditor.viewStates.get(path);
      if (state) editor.restoreViewState(state);
      this.path = path;
      this.focused.clear();
    }
    // the file may have changed on disk
    if (model.getValue() !== text) model.setValue(text);
  }

  /** Puts the lines forward and scrolls to them; `null` clears them. */
  reveal(range: LineRange | null): void {
    if (!range) return this.focused.clear();
    const last = this.editor.getModel()?.getLineCount() ?? range.to;
    const to = Math.min(range.to, last);
    this.focused.set([{ range: new this.monaco.Range(range.from, 1, to, 1), options: { isWholeLine: true, className: 'cv-focused-lines', linesDecorationsClassName: 'cv-focused-bar' } }]);
    this.editor.revealLineNearTop(range.from, this.monaco.editor.ScrollType.Smooth);
  }

  focus(): void {
    this.editor.focus();
  }

  destroy(): void {
    if (this.path !== null) CodeEditor.viewStates.set(this.path, this.editor.saveViewState());
    this.editor.dispose();
  }
}
