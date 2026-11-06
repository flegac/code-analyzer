/** Stroke paths on a 24 × 24 grid. */
export const ICON_PATHS = {
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  layout: ['M3 3h8v8H3z', 'M13 3h8v5h-8z', 'M13 10h8v11h-8z', 'M3 13h8v8H3z'],
  filter: ['M3 4h18l-7 8v6l-4 2v-8z'],
  eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  code: ['M8 6l-6 6 6 6', 'M16 6l6 6-6 6'],
  table: ['M3 4h18v16H3z', 'M3 10h18', 'M3 15h18', 'M9 4v16'],
  alert: ['M12 3l10 18H2z', 'M12 10v5', 'M12 18v.5'],
  clusters: ['M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M6 13a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z', 'M18 13a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z'],
  chart: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
  report: ['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 13h7', 'M9 17h7'],
  terminal: ['M4 17l6-6-6-6', 'M12 19h8'],
} as const;

export type IconName = keyof typeof ICON_PATHS;
