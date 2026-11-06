import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { yaml } from '@codemirror/lang-yaml';
import { bracketMatching, defaultHighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { type Diagnostic, lintGutter, setDiagnostics } from '@codemirror/lint';
import { EditorState, type Extension, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  Decoration,
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';

import { offsetOfByteColumn } from './byte-column';
import { sqlLanguage } from './sql-language';

/** The lines (one-based, both included) put forward in the file. */
export interface LineRange {
  from: number;
  to: number;
}

const setRange = StateEffect.define<LineRange | null>();
const focusedLine = Decoration.line({ class: 'cm-focused-lines' });

const focusedLines = StateField.define({
  create: () => Decoration.none,
  update(lines, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(setRange)) continue;
      const builder = new RangeSetBuilder<Decoration>();
      const { doc } = transaction.state;
      if (effect.value) {
        for (let number = Math.max(effect.value.from, 1); number <= Math.min(effect.value.to, doc.lines); number++) builder.add(doc.line(number).from, doc.line(number).from, focusedLine);
      }
      return builder.finish();
    }
    return lines.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

export type EditorLanguage = 'python' | 'typescript' | 'rust' | 'java' | 'cpp' | 'glsl' | 'slang' | 'sql' | 'yaml';

/** A problem reported by the server: one-based line of the file, column counted in UTF-8 bytes. */
export interface EditorProblem {
  line: number;
  column: number;
  message: string;
}

export interface CodeEditorOptions {
  text: string;
  language: EditorLanguage;
  /** Number of the file line the text starts at, so the gutter shows the real line numbers. */
  firstLine: number;
  onChange: (text: string) => void;
  /** Ctrl/Cmd + Enter. */
  onSubmit: () => void;
}

const LANGUAGES: Record<EditorLanguage, () => Extension> = {
  python: () => python(),
  typescript: () => javascript({ typescript: true, jsx: true }),
  rust: () => rust(),
  java: () => java(),
  cpp: () => cpp(),
  glsl: () => cpp(),
  slang: () => cpp(),
  sql: () => sqlLanguage,
  yaml: () => yaml(),
};

/** A code editor (CodeMirror 6) for one piece of code: highlighting, undo, problems underlined. */
export class CodeEditor {
  private readonly view: EditorView;
  private firstLine: number;
  private silent = false;

  constructor(
    parent: HTMLElement,
    private readonly callbacks: Pick<CodeEditorOptions, 'onChange' | 'onSubmit'>,
    options: Pick<CodeEditorOptions, 'text' | 'language' | 'firstLine'>,
  ) {
    this.firstLine = options.firstLine;
    this.view = new EditorView({ parent, state: this.stateOf(options.text, options.language) });
  }

  get text(): string {
    return this.view.state.doc.toString();
  }

  /** Replaces the text without telling `onChange`, and forgets the undo history of the previous one. */
  setText(text: string, firstLine: number, language: EditorLanguage): void {
    this.firstLine = firstLine;
    this.silent = true;
    this.view.setState(this.stateOf(text, language));
    this.silent = false;
  }

  /** Underlines the problems that fall inside the text; returns how many did. */
  showProblems(problems: readonly EditorProblem[]): number {
    const { doc } = this.view.state;
    const marks: Diagnostic[] = [];
    for (const problem of problems) {
      const number = problem.line - this.firstLine + 1;
      if (number < 1 || number > doc.lines) continue;
      const line = doc.line(number);
      const from = line.from + offsetOfByteColumn(line.text, problem.column - 1);
      const to = Math.min(line.to, Math.max(from + 1, line.from + offsetOfByteColumn(line.text, problem.column)));
      marks.push({ from, to, severity: 'error', message: problem.message });
    }
    this.view.dispatch(setDiagnostics(this.view.state, marks));
    return marks.length;
  }

  /** Puts the lines forward and scrolls to them, with a few lines of context above; `null` clears them. */
  reveal(range: LineRange | null): void {
    this.view.dispatch({ effects: setRange.of(range) });
    if (!range) return;
    const line = this.view.state.doc.line(Math.min(Math.max(range.from, 1), this.view.state.doc.lines));
    this.view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 3 * this.view.defaultLineHeight }) });
  }

  focus(): void {
    this.view.focus();
  }

  destroy(): void {
    this.view.destroy();
  }

  private stateOf(text: string, language: EditorLanguage): EditorState {
    return EditorState.create({
      doc: text,
      extensions: [
        lineNumbers({ formatNumber: (line) => String(line + this.firstLine - 1) }),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        lintGutter(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        oneDark,
        focusedLines,
        LANGUAGES[language](),
        EditorView.theme({
          '&': { height: '100%', fontSize: '12px' },
          '.cm-scroller': { fontFamily: 'ui-monospace, Consolas, monospace' },
          '.cm-focused-lines': { backgroundColor: 'rgba(79, 140, 255, 0.2)', boxShadow: 'inset 3px 0 0 #4f8cff' },
        }),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              this.callbacks.onSubmit();
              return true;
            },
          },
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !this.silent) this.callbacks.onChange(update.state.doc.toString());
        }),
      ],
    });
  }
}
