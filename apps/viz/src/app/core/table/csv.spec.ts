import { describe, expect, it } from 'vitest';

import { toCsv } from './csv';

describe('toCsv', () => {
  it('writes a header and the rows in the order of the columns', () => {
    expect(toCsv([{ id: 'a', n: 1, x: 'ignored' }], ['n', 'id'])).toBe('n,id\n1,a');
  });

  it('quotes what needs it and leaves missing values empty', () => {
    expect(toCsv([{ id: 'a,"b"', n: null }], ['id', 'n'])).toBe('id,n\n"a,""b""",');
  });
});
