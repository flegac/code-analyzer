import { describe, expect, it } from 'vitest';

import { type DockState, activate, initialDock, isShown, move, openGroup, resize, restore, show, toggle, zoneOf } from './dock-model';

describe('dock model', () => {
  it('opens a panel in its own zone, as the tab on show', () => {
    const state = show(initialDock(), 'nodes');

    expect(state.zones.bottom).toMatchObject({ panels: ['nodes'], active: 'nodes' });
  });

  it('shows a tab that is open but hidden behind another, and closes the one that is shown', () => {
    const behind = initialDock();
    expect(isShown(behind, 'legend')).toBe(false);

    const shown = toggle(behind, 'legend');
    expect(isShown(shown, 'legend')).toBe(true);

    const closed = toggle(shown, 'legend');
    expect(zoneOf(closed, 'legend')).toBeNull();
    expect(closed.zones.right.active).toBe('view');
  });

  it('opens grouped panels as tabs of one zone, keeping the one on show', () => {
    const opened = openGroup(initialDock(), ['details', 'code']);
    expect(opened.zones.bottom.panels).toEqual(['details', 'code']);
    expect(opened.zones.bottom.active).toBe('details');
    const onCode = activate(opened, 'bottom', 'code');
    expect(openGroup(onCode, ['details', 'code']).zones.bottom.active).toBe('code');
  });

  it('moves a panel to another zone at the place asked for, and remembers it as its home', () => {
    const state = move(initialDock(), 'legend', 'left', 0);

    expect(state.zones.left.panels).toEqual(['legend', 'browser']);
    expect(state.zones.left.active).toBe('legend');
    expect(state.zones.right.panels).toEqual(['clusters', 'config', 'view']);

    const reopened = show(toggle(state, 'legend'), 'legend');
    expect(zoneOf(reopened, 'legend')).toBe('left');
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
        left: { panels: ['code', 'nope', 'code'], active: 'gone', size: 420 },
        right: { panels: ['code', 'legend'], active: 'legend', size: 'wide' },
      },
      homes: { code: 'bottom', legend: 'sideways' },
    };

    const state: DockState = restore(saved);

    expect(state.zones.left).toEqual({ panels: ['code'], active: 'code', size: 420 });
    expect(state.zones.right).toMatchObject({ panels: ['legend'], active: 'legend', size: 340 });
    expect(state.homes.code).toBe('bottom');
    expect(state.homes.legend).toBe('right');
    expect(restore('junk')).toEqual(initialDock());
  });
});
