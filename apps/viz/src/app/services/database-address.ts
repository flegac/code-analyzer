/** What a database address holds apart from the address: the login the viewer never shows nor keeps. */
export interface SplitAddress {
  /** The address without its user and password. */
  address: string;
  user?: string;
  password?: string;
}

const decode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * Takes the user and the password out of `postgres://user:password@host/db`, so that they can be sent to the server
 * once and the address shown and remembered without them. A SQLite path, and anything that is no `scheme://` address,
 * is returned as it is.
 */
export function splitDatabaseAddress(text: string): SplitAddress {
  const trimmed = text.trim();
  const match = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@([^/?#]*)(.*)$/i.exec(trimmed);
  if (!match || /^sqlite/i.test(trimmed)) return { address: trimmed };
  const [, scheme, login, host, rest] = match;
  const colon = login.indexOf(':');
  const user = decode(colon < 0 ? login : login.slice(0, colon));
  const password = colon < 0 ? undefined : decode(login.slice(colon + 1));
  return { address: `${scheme}${host}${rest}`, ...(user ? { user } : {}), ...(password ? { password } : {}) };
}
