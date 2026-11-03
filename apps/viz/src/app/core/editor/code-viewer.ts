import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState, RangeSetBuilder } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { Decoration, EditorView, lineNumbers } from '@codemirror/view';

import { type EditorLanguage, languageExtension } from './code-editor';

/** The lines (one-based, both included) put forward in the file. */
export interface LineRange {
  from: number;
  to: number;
}

const highlighted = Decoration.line({ class: 'cm-focused-lines' });

/** A code viewer (CodeMirror 6): a whole file to read, with a range of lines put forward and scrolled into view. */
export class CodeViewer {
  private readonly view: EditorView;

  constructor(parent: HTMLElement) {
    this.view = new EditorView({ parent, state: this.stateOf('', 'typescript', null) });
  }

  show(text: string, language: EditorLanguage, range: LineRange | null): void {
    this.view.setState(this.stateOf(text, language, range));
    if (!range) return;
    const line = this.view.state.doc.line(Math.min(Math.max(range.from, 1), this.view.state.doc.lines));
    // a few lines of context above the code put forward
    this.view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 3 * this.view.defaultLineHeight }) });
  }

  destroy(): void {
    this.view.destroy();
  }

  private stateOf(text: string, language: EditorLanguage, range: LineRange | null): EditorState {
    return EditorState.create({
      doc: text,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        lineNumbers(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        oneDark,
        languageExtension(language),
        EditorView.decorations.of((view) => {
          const builder = new RangeSetBuilder<Decoration>();
          if (!range) return builder.finish();
          const last = Math.min(range.to, view.state.doc.lines);
          for (let number = Math.max(range.from, 1); number <= last; number++) builder.add(view.state.doc.line(number).from, view.state.doc.line(number).from, highlighted);
          return builder.finish();
        }),
        EditorView.theme({
          '&': { height: '100%', fontSize: '12px' },
          '.cm-scroller': { fontFamily: 'ui-monospace, Consolas, monospace' },
          '.cm-focused-lines': { backgroundColor: 'rgba(79, 140, 255, 0.2)', boxShadow: 'inset 3px 0 0 #4f8cff' },
        }),
      ],
    });
  }
}
