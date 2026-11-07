import { describe, expect, it } from 'vitest';

import { type DockState, documentTab, initialDock, hide, isShown, move, resize, restore, show, toggle, zoneOf } from './dock-model';

describe('dock model', () => {
  it('opens a panel in its own zone, as the tab on show', () => {
    const state = show(initialDock(), 'nodes');

    expect(state.zones.bottom).toMatchObject({ panels: ['nodes'], active: 'nodes' });
  });

  it('shows a tab that is open but hidden behind another, and closes the one that is shown', () => {
    const behind = initialDock();
    expect(isShown(behind, 'config')).toBe(false);

    const shown = toggle(behind, 'config');
    expect(isShown(shown, 'config')).toBe(true);

    const closed = toggle(shown, 'config');
    expect(zoneOf(closed, 'config')).toBeNull();
    expect(closed.zones.right.active).toBe('clusters');
  });

  it('opens a document in the bottom zone, as a tab among the others, and forgets it when it is closed', () => {
    const tab = documentTab('src/main.rs');
    const opened = show(show(initialDock(), 'nodes'), tab);

    expect(opened.zones.bottom).toMatchObject({ panels: ['nodes', tab], active: tab });
    expect(zoneOf(hide(opened, tab), tab)).toBeNull();
  });

  it('moves a panel to another zone at the place asked for, and remembers it as its home', () => {
    const state = move(initialDock(), 'config', 'left', 0);

    expect(state.zones.left.panels).toEqual(['config', 'browser']);
    expect(state.zones.left.active).toBe('config');
    expect(state.zones.right.panels).toEqual(['clusters']);

    const reopened = show(toggle(state, 'config'), 'config');
    expect(zoneOf(reopened, 'config')).toBe('left');
  });

  it('only changes the home of a closed panel when it is moved', () => {
    const state = move(initialDock(), 'nodes', 'right');

    expect(zoneOf(state, 'nodes')).toBeNull();
    expect(zoneOf(show(state, 'nodes'), 'nodes')).toBe('right');
  });

  it('keeps a size above the minimum', () => {
    expect(resize(initialDock(), 'left', 10).zones.left.size).toBe(160);
  });

  it('restores a saved layout, dropping what it cannot place twice or does not know', () => {
    const saved: unknown = {
      zones: {
        left: { panels: ['config', 'nope', 'config', 'doc:a.rs'], active: 'gone', size: 420 },
        right: { panels: ['config', 'style'], active: 'config', size: 'wide' },
      },
      homes: { legend: 'sideways' },
    };

    const state: DockState = restore(saved);

    expect(state.zones.left).toEqual({ panels: ['config'], active: 'config', size: 420 });
    expect(state.zones.right).toMatchObject({ panels: ['style'], size: 340 });
    expect(state.homes.config).toBe('right');
    expect(restore('junk')).toEqual(initialDock());
  });
});
