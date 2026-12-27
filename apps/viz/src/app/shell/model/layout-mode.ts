/** How the window is laid out: panels docked around the graph like an IDE, or the graph alone with one panel at a time. */
export type LayoutMode = 'desktop' | 'mobile';

/** What the person chose: one of the layouts, or whichever fits the screen. */
export type ModePreference = LayoutMode | 'auto';

export const MODE_PREFERENCES: readonly ModePreference[] = ['auto', 'desktop', 'mobile'];

/** A narrow window, or a touch screen held sideways (a phone), has no room for docked panels. */
export const MOBILE_QUERY = '(max-width: 768px), (pointer: coarse) and (max-height: 500px)';

export const resolveMode = (preference: ModePreference, compact: boolean): LayoutMode =>
  preference === 'auto' ? (compact ? 'mobile' : 'desktop') : preference;

/** A saved preference, checked. */
export const restorePreference = (saved: unknown): ModePreference =>
  MODE_PREFERENCES.includes(saved as ModePreference) ? (saved as ModePreference) : 'auto';
