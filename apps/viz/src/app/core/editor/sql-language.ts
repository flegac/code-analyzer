import { StreamLanguage } from '@codemirror/language';

const KEYWORDS = new Set(
  `add all alter and as asc begin between by case check column commit constraint create cross database declare default delete desc distinct drop else end exists foreign from full function group having if in index inner insert into is join key left like limit not null offset on or order outer primary procedure references replace return returns right rollback select set table then trigger union unique update using values view when where with`.split(' '),
);
const TYPES = new Set(`bigint boolean char date decimal double float int integer json numeric real serial smallint text time timestamp uuid varchar`.split(' '));

/** Light SQL highlighting: keywords, types, strings, numbers and comments. */
export const sqlLanguage = StreamLanguage.define<{ block: boolean }>({
  startState: () => ({ block: false }),
  token(stream, state) {
    if (state.block) {
      if (stream.skipTo('*/')) {
        stream.match('*/');
        state.block = false;
      } else stream.skipToEnd();
      return 'comment';
    }
    if (stream.eatSpace()) return null;
    if (stream.match('--')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match('/*')) {
      state.block = true;
      return 'comment';
    }
    const quote = stream.peek();
    if (quote === "'" || quote === '"' || quote === '`') {
      stream.next();
      while (!stream.eol() && stream.next() !== quote);
      return quote === "'" ? 'string' : 'variableName';
    }
    if (stream.match(/^\d+(\.\d+)?/)) return 'number';
    if (stream.match(/^[A-Za-z_][\w$]*/)) {
      const word = stream.current().toLowerCase();
      return KEYWORDS.has(word) ? 'keyword' : TYPES.has(word) ? 'typeName' : null;
    }
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: '--', block: { open: '/*', close: '*/' } } },
});
