export interface MenuItem {
  label?: string;
  hint?: string;
  checked?: boolean;
  disabled?: boolean;
  separator?: boolean;
  /** A toggle: the menu stays open so that several can be switched in a row. */
  keepOpen?: boolean;
  run?: () => void;
}

export interface Menu {
  label: string;
  items: MenuItem[];
}

export const SEPARATOR: MenuItem = { separator: true };
