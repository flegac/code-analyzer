import { Injectable, computed, effect, signal } from '@angular/core';

import { MOBILE_QUERY, type LayoutMode, type ModePreference, resolveMode, restorePreference } from '../core/dock/layout-mode';

const STORAGE_KEY = 'code-analyzer.layout-mode';

/** Desktop (docked panels) or mobile (the graph, one panel at a time): by the screen, unless the person picked one. */
@Injectable({ providedIn: 'root' })
export class LayoutModeService {
  readonly preference = signal<ModePreference>(read());
  readonly mode = computed<LayoutMode>(() => resolveMode(this.preference(), this.compact()));
  readonly mobile = computed(() => this.mode() === 'mobile');

  private readonly compact = signal(false);

  constructor() {
    if (typeof matchMedia === 'function') {
      const query = matchMedia(MOBILE_QUERY);
      this.compact.set(query.matches);
      query.addEventListener('change', (event) => this.compact.set(event.matches));
    }
    effect(() => store(this.preference()));
  }
}

function read(): ModePreference {
  try {
    return restorePreference(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

function store(preference: ModePreference): void {
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // storage can be refused: the choice then lasts for the session only
  }
}
