import { describe, expect, it } from 'vitest';

import { type DockState, documentTab, initialDock, hide, isShown, move, resize, restore, show, toggle, zoneOf } from './dock-model';

describe('dock model', () => {
  it('opens a panel in its own zone, as the tab on show', () => {
    const state = show(initialDock(), 'problems');

    expect(state.zones.bottom).toMatchObject({ panels: ['problems'], active: 'problems' });
  });

  it('shows a tab that is open but hidden behind another, and closes the one that is shown', () => {
    const behind = initialDock();
    expect(isShown(behind, 'problems')).toBe(false);

    const shown = toggle(behind, 'problems');
    expect(isShown(shown, 'problems')).toBe(true);

    const closed = toggle(shown, 'problems');
    expect(zoneOf(closed, 'problems')).toBeNull();
    expect(closed.zones.right.active).toBe('config');
  });

  it('opens on the configuration, the clusters behind it, even when the clusters were shown last', () => {
    expect(initialDock().zones.right).toMatchObject({ panels: ['config', 'clusters'], active: 'config' });
    const saved = { zones: { right: { panels: ['clusters', 'config'], active: 'clusters', size: 340 } } };
    expect(restore(saved).zones.right).toMatchObject({ panels: ['clusters', 'config'], active: 'config' });
  });

  it('opens a document in the bottom zone, as a tab among the others, and forgets it when it is closed', () => {
    const tab = documentTab('src/main.rs');
    const opened = show(show(initialDock(), 'problems'), tab);

    expect(opened.zones.bottom).toMatchObject({ panels: ['problems', tab], active: tab });
    expect(zoneOf(hide(opened, tab), tab)).toBeNull();
  });

  it('moves a panel to another zone at the place asked for, and remembers it as its home', () => {
    const state = move(show(initialDock(), 'problems'), 'config', 'bottom', 0);

    expect(state.zones.bottom.panels).toEqual(['config', 'problems']);
    expect(state.zones.bottom.active).toBe('config');
    expect(state.zones.right.panels).toEqual(['clusters']);

    const reopened = show(toggle(state, 'config'), 'config');
    expect(zoneOf(reopened, 'config')).toBe('bottom');
  });

  it('only changes the home of a closed panel when it is moved', () => {
    const state = move(initialDock(), 'problems', 'right');

    expect(zoneOf(state, 'problems')).toBeNull();
    expect(zoneOf(show(state, 'problems'), 'problems')).toBe('right');
  });

  it('keeps a size above the minimum', () => {
    expect(resize(initialDock(), 'left', 10).zones.left.size).toBe(160);
  });

  it('restores a saved layout, dropping what it cannot place twice or does not know', () => {
    const saved: unknown = {
      zones: {
        left: { panels: ['browser', 'config', 'nope', 'config', 'doc:a.rs'], active: 'gone', size: 420 },
        right: { panels: ['config', 'clusters'], active: 'config', size: 'wide' },
      },
      homes: { legend: 'sideways' },
    };

    const state: DockState = restore(saved);

    expect(state.zones.left).toEqual({ panels: ['config'], active: 'config', size: 420 });
    expect(state.zones.right).toMatchObject({ panels: ['clusters'], size: 340 });
    expect(state.homes.config).toBe('right');
    expect(restore('junk')).toEqual(initialDock());
  });
});
