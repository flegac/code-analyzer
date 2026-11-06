/** Stroke paths on a 24 × 24 grid. */
export const ICON_PATHS = {
  files: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M9 13h6', 'M9 17h6'],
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
  details: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 11v5', 'M12 8v.5'],
  view: ['M4 7h16', 'M4 12h16', 'M4 17h16', 'M9 5v4', 'M15 10v4', 'M8 15v4'],
  config: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3'],
  legend: ['M4 6h3', 'M11 6h9', 'M4 12h3', 'M11 12h9', 'M4 18h3', 'M11 18h9'],
  terminal: ['M4 17l6-6-6-6', 'M12 19h8'],
} as const;

export type IconName = keyof typeof ICON_PATHS;
