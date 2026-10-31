import { describe, expect, it } from 'vitest';

import { type Row, parseQuery } from './query';

const COLUMNS = ['id', 'kind', 'file', 'fanIn'];
const rows: Row[] = [
  { id: 'app.run', kind: 'function', file: 'app.py', fanIn: 8 },
  { id: 'app.tests.check', kind: 'function', file: 'tests/app.py', fanIn: 0 },
  { id: 'app.Config', kind: 'class', file: 'app.py', fanIn: 3 },
  { id: 'lib', kind: 'module', file: null, fanIn: null },
];
const ids = (query: string) => rows.filter(parseQuery(query, COLUMNS).matches).map((row) => row['id']);

describe('parseQuery', () => {
  it('matches everything when empty', () => {
    const query = parseQuery('   ', COLUMNS);
    expect(query.isEmpty).toBe(true);
    expect(ids('')).toHaveLength(4);
  });

  it('searches the id and the text columns, ignoring case', () => {
    expect(ids('CONFIG')).toEqual(['app.Config']);
    expect(ids('tests/')).toEqual(['app.tests.check']);
  });

  it('needs every term', () => {
    expect(ids('app function')).toEqual(['app.run', 'app.tests.check']);
  });

  it('negates with a dash', () => {
    expect(ids('app -tests')).toEqual(['app.run', 'app.Config']);
  });

  it('filters a column by containing text or exact value', () => {
    expect(ids('kind:func')).toEqual(['app.run', 'app.tests.check']);
    expect(ids('kind=class')).toEqual(['app.Config']);
    expect(ids('kind!=function')).toEqual(['app.Config', 'lib']);
  });

  it('compares numbers', () => {
    expect(ids('fanIn>2')).toEqual(['app.run', 'app.Config']);
    expect(ids('fanIn>=8')).toEqual(['app.run']);
    expect(ids('fanIn<1')).toEqual(['app.tests.check']);
    expect(ids('fanIn=0')).toEqual(['app.tests.check']);
  });

  it('keeps quoted values together', () => {
    expect(ids('file:"tests/app"')).toEqual(['app.tests.check']);
  });

  it('matches the id with a regular expression', () => {
    expect(ids('/^app\\.[A-Z]/')).toEqual(['app.Config']);
    expect(ids('/CONFIG/i')).toEqual(['app.Config']);
  });

  it('reads column names without regard to case, and reports unknown ones', () => {
    expect(ids('FANIN>5')).toEqual(['app.run']);
    expect(parseQuery('colour:red', COLUMNS).unknownColumns).toEqual(['colour']);
    expect(ids('colour:red')).toEqual([]);
  });

  it('ignores a broken regular expression', () => {
    expect(ids('/(/')).toHaveLength(4);
  });
});
