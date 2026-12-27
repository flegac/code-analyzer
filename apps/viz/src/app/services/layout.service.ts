import { Injectable, signal } from '@angular/core';

import type { PanelId } from '../core/dock/dock-model';
import type { IconName } from '../shared/util/icon-paths';

export interface Activity {
  id: PanelId;
  label: string;
  icon: IconName;
  /** Keyboard shortcut (AZERTY top row). */
  key?: string;
  hint: string;
}

/** The views of the graph, then the problems: the order of the activity bar and of the View menu. */
export const ACTIVITIES: readonly Activity[] = [
  { id: 'clusters', label: 'Clusters', icon: 'clusters', hint: 'The clusters of the hierarchy: go into one, list its parts' },
  { id: 'config', label: 'Configuration', icon: 'config', hint: 'What the graph shows and what it stands for: settings, nodes, links, legend' },
  { id: 'problems', label: 'Problems', icon: 'alert', hint: 'The design problems the audit found, by rule or by file' },
];

/** Where each group of the bar and the menu ends: the views, the problems. */
export const ACTIVITY_GROUPS: readonly (readonly Activity[])[] = [ACTIVITIES.slice(0, 2), ACTIVITIES.slice(2)];

@Injectable({ providedIn: 'root' })
export class LayoutService {
  /** The popup with the figures about the view. */
  readonly statsOpen = signal(false);
  /** The dependency matrix of the clusters, beside the 3D view. */
  readonly matrixOpen = signal(false);
  /** What the cluster looked at holds is laid flat over the scene. */
  readonly flatOpen = signal(false);
  /** The popup to parse a code base. */
  readonly parseOpen = signal(false);
  /** What the parse popup reads: a folder of the machine, a git repository the server downloads, or a database. */
  readonly parseSource = signal<'folder' | 'git' | 'database'>('folder');
  /** The database address the dialog opens with, to read a data model again: never with a user or a password. */
  readonly parseDatabase = signal('');
  /** The user typed in the dialog, when it is given apart from the address; emptied once it is sent. */
  readonly parseUser = signal('');
  /** The popup to choose the address of the server. */
  readonly serverOpen = signal(false);
  /** The popup with the languages of the parser and its plugins. */
  readonly languagesOpen = signal(false);
}
