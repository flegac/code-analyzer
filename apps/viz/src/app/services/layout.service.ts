import { Injectable, signal } from '@angular/core';

import type { PanelId } from '../core/dock/dock-model';
import type { IconName } from '../core/util/icon-paths';

export interface Activity {
  id: PanelId;
  label: string;
  icon: IconName;
  /** Keyboard shortcut (AZERTY top row). */
  key?: string;
  hint: string;
}

/** The files, then the views of the graph, then the problems: the order of the activity bar and of the View menu. */
export const ACTIVITIES: readonly Activity[] = [
  { id: 'browser', label: 'Files', icon: 'folder', key: '(', hint: 'Browse the files of the project, open them, edit and save' },
  { id: 'clusters', label: 'Clusters', icon: 'clusters', hint: 'The clusters of the hierarchy: go into one, list its parts' },
  { id: 'config', label: 'Configuration', icon: 'config', hint: 'What the graph shows and what it stands for: settings, nodes, links, legend' },
  { id: 'problems', label: 'Problems', icon: 'alert', hint: 'The design problems the audit found, by rule or by file' },
];

/** Where each group of the bar and the menu ends: the files, the views, the problems. */
export const ACTIVITY_GROUPS: readonly (readonly Activity[])[] = [ACTIVITIES.slice(0, 1), ACTIVITIES.slice(1, 3), ACTIVITIES.slice(3)];

@Injectable({ providedIn: 'root' })
export class LayoutService {
  /** The popup with the figures about the view. */
  readonly statsOpen = signal(false);
  /** The popup to parse a code base. */
  readonly parseOpen = signal(false);
  /** What the parse popup reads: a folder of the machine, a git repository the server downloads, or a database. */
  readonly parseSource = signal<'folder' | 'git' | 'database'>('folder');
  /** The database address the dialog opens with, to read a data model again (its password is asked again). */
  readonly parseDatabase = signal('');
  /** The user of that database, when it was given apart from the address. */
  readonly parseUser = signal('');
  /** The popup to choose the address of the server. */
  readonly serverOpen = signal(false);
  /** The popup with the languages of the parser and its plugins. */
  readonly languagesOpen = signal(false);
}
