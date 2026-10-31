export type Row = Record<string, unknown>;

type Operator = ':' | '=' | '!=' | '>' | '>=' | '<' | '<=';

type Term =
  | { kind: 'text'; text: string; negated: boolean }
  | { kind: 'regex'; pattern: RegExp; negated: boolean }
  | { kind: 'column'; column: string; operator: Operator; value: string; negated: boolean };

export interface RowQuery {
  matches(row: Row): boolean;
  /** Columns named in the query that the table does not have. */
  unknownColumns: string[];
  isEmpty: boolean;
}

const OPERATORS: readonly Operator[] = ['!=', '>=', '<=', ':', '=', '>', '<'];

/**
 * A search over the rows, as terms separated by spaces, all of which must hold:
 * `text` (in the id or any text column), `"two words"`, `column:text` (contains), `column=value`,
 * `column!=value`, `column>5` (also `>=`, `<`, `<=`), `/regex/i`, and `-` in front to negate a term.
 */
export function parseQuery(source: string, columns: readonly string[]): RowQuery {
  const terms = tokens(source).flatMap((token) => toTerm(token) ?? []);
  const known = new Map(columns.map((column) => [column.toLowerCase(), column]));
  const unknownColumns = terms.flatMap((term) => (term.kind === 'column' && !known.has(term.column.toLowerCase()) ? [term.column] : []));
  const textColumns = columns.filter((column) => column !== 'id');

  const holds = (term: Term, row: Row): boolean => {
    switch (term.kind) {
      case 'regex':
        return term.pattern.test(String(row['id'] ?? ''));
      case 'text': {
        const needle = term.text.toLowerCase();
        const inId = String(row['id'] ?? '').toLowerCase().includes(needle);
        return inId || textColumns.some((column) => typeof row[column] === 'string' && (row[column] as string).toLowerCase().includes(needle));
      }
      case 'column': {
        const column = known.get(term.column.toLowerCase());
        return column !== undefined && compares(row[column], term.operator, term.value);
      }
    }
  };

  return {
    matches: (row) => terms.every((term) => holds(term, row) !== term.negated),
    unknownColumns: [...new Set(unknownColumns)],
    isEmpty: terms.length === 0,
  };
}

/** Splits on spaces, keeping quoted text together (`name:"a b"` is one token). */
function tokens(source: string): string[] {
  const result: string[] = [];
  let current = '';
  let quoted = false;
  for (const char of source) {
    if (char === '"') quoted = !quoted;
    else if (char === ' ' && !quoted) {
      if (current) result.push(current);
      current = '';
    } else current += char;
  }
  if (current) result.push(current);
  return result;
}

function toTerm(token: string): Term | null {
  const negated = token.startsWith('-') && token.length > 1;
  const body = negated ? token.slice(1) : token;

  const regex = /^\/(.+)\/([a-z]*)$/.exec(body);
  if (regex) {
    try {
      return { kind: 'regex', pattern: new RegExp(regex[1], regex[2]), negated };
    } catch {
      return null;
    }
  }

  for (const operator of OPERATORS) {
    const at = body.indexOf(operator);
    if (at > 0) return { kind: 'column', column: body.slice(0, at), operator, value: body.slice(at + operator.length), negated };
  }
  return { kind: 'text', text: body, negated };
}

function compares(cell: unknown, operator: Operator, value: string): boolean {
  if (cell === null || cell === undefined) return operator === '!=';
  const number = Number(value);
  if (typeof cell === 'number' && value.trim() !== '' && !Number.isNaN(number)) {
    switch (operator) {
      case ':':
      case '=':
        return cell === number;
      case '!=':
        return cell !== number;
      case '>':
        return cell > number;
      case '>=':
        return cell >= number;
      case '<':
        return cell < number;
      case '<=':
        return cell <= number;
    }
  }
  const text = String(cell).toLowerCase();
  const wanted = value.toLowerCase();
  switch (operator) {
    case ':':
      return text.includes(wanted);
    case '=':
      return text === wanted;
    case '!=':
      return text !== wanted;
    default:
      return false;
  }
}
