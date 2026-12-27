import { describe, expect, it } from 'vitest';

import { splitDatabaseAddress } from './database-address';

describe('splitDatabaseAddress', () => {
  it('takes the user and the password out of the address', () => {
    expect(splitDatabaseAddress('postgres://shop:p%40ss@db.local:5432/shop?sslmode=require')).toEqual({
      address: 'postgres://db.local:5432/shop?sslmode=require',
      user: 'shop',
      password: 'p@ss',
    });
  });

  it('takes a user alone', () => {
    expect(splitDatabaseAddress('mysql://reader@db.local/shop')).toEqual({ address: 'mysql://db.local/shop', user: 'reader' });
  });

  it('leaves an address with no login, and a SQLite file, as they are', () => {
    expect(splitDatabaseAddress(' postgres://db.local/shop ')).toEqual({ address: 'postgres://db.local/shop' });
    expect(splitDatabaseAddress('C:\\data\\shop.db')).toEqual({ address: 'C:\\data\\shop.db' });
    expect(splitDatabaseAddress('sqlite:///data/shop.db')).toEqual({ address: 'sqlite:///data/shop.db' });
  });

  it('is not fooled by an @ further along the address', () => {
    expect(splitDatabaseAddress('postgres://db.local/shop?options=a@b')).toEqual({ address: 'postgres://db.local/shop?options=a@b' });
  });
});
