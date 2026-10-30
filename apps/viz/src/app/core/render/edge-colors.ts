/** Link colour of each typed edge kind; writes and reads stand out against calls and imports. */
export const EDGE_COLORS: Readonly<Record<string, string>> = {
  writes: '#ff9f43',
  reads: '#54a0ff',
  calls: '#1dd1a1',
  imports: '#8395a7',
  extends: '#feca57',
  implements: '#a29bfe',
  type_of: '#ff6b81',
};
