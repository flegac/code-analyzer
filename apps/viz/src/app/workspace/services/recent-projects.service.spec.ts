import { beforeEach, describe, expect, it } from 'vitest';

import type { ParseRequest } from './api.service';
import { RecentProjectsService } from './recent-projects.service';

const request: ParseRequest = { root: '', git: 'https://github.com/pallets/flask', name: '', langs: [], exclude: [], gitignore: true };

describe('RecentProjectsService', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the source of an analysed project when it is opened again', () => {
    const recents = new RecentProjectsService();

    recents.analysed('flask', request);
    recents.analysed('zod', { ...request, git: 'https://github.com/colinhacks/zod' });
    recents.opened('flask');

    expect(recents.projects().map((project) => project.name)).toEqual(['flask', 'zod']);
    expect(recents.sourceOf('flask')?.git).toBe('https://github.com/pallets/flask');
  });

  it('is found again by a new session', () => {
    new RecentProjectsService().analysed('flask', request);

    expect(new RecentProjectsService().sourceOf('flask')?.git).toBe(request.git);
  });

  it('forgets one project, or all of them', () => {
    const recents = new RecentProjectsService();
    recents.opened('a');
    recents.opened('b');

    recents.forget('a');
    expect(recents.projects().map((project) => project.name)).toEqual(['b']);

    recents.clear();
    expect(new RecentProjectsService().projects()).toEqual([]);
  });
});
