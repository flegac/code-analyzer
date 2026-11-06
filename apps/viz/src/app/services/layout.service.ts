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

/** The workflow panels, then the views of the graph, then the tables: the order of the activity bar and of the View menu. */
export const ACTIVITIES: readonly Activity[] = [
  { id: 'catalog', label: 'Catalogue', icon: 'folder', key: '(', hint: 'Pick a project, or parse a code base' },
  { id: 'browser', label: 'Files', icon: 'files', hint: 'Browse the files of the project, open them, edit and save' },
  { id: 'layouts', label: 'Placement', icon: 'layout', key: 'é', hint: 'Where the nodes and the clusters stand in 3D' },
  { id: 'filter', label: 'Filter', icon: 'filter', key: '"', hint: 'What is shown: nodes, links, labels' },
  { id: 'style', label: 'Style', icon: 'eye', key: "'", hint: 'The look: colours, shapes, sizes, labels, links' },
  { id: 'code', label: 'Code', icon: 'code', key: '-', hint: 'Read the code of the selected node, in its file' },
  { id: 'clusters', label: 'Clusters', icon: 'clusters', hint: 'The clusters of the hierarchy: go into one, list its parts' },
  { id: 'details', label: 'Node', icon: 'details', hint: 'What is known of the selected node' },
  { id: 'view', label: 'View', icon: 'view', hint: 'Camera, layout and display of the graph' },
  { id: 'config', label: 'Configuration', icon: 'config', hint: 'What the graph shows: notions, nodes, links' },
  { id: 'legend', label: 'Legend', icon: 'legend', hint: 'The colours, sizes and arrows of the view' },
  { id: 'nodes', label: 'Table of the nodes', icon: 'table', key: '&', hint: 'Search, pick and act on the nodes' },
  { id: 'problems', label: 'Table of the problems', icon: 'alert', hint: 'The design problems the audit found' },
];

/** Where each group of the bar and the menu ends: the workflow panels, the views, the tables. */
export const ACTIVITY_GROUPS: readonly (readonly Activity[])[] = [ACTIVITIES.slice(0, 6), ACTIVITIES.slice(6, 11), ACTIVITIES.slice(11)];

@Injectable({ providedIn: 'root' })
export class LayoutService {
  /** The popup with the figures about the view. */
  readonly statsOpen = signal(false);
  /** The popup to parse a code base. */
  readonly parseOpen = signal(false);
  /** What the parse popup reads: a folder of the machine or a git repository the server downloads. */
  readonly parseSource = signal<'folder' | 'git'>('folder');
  /** The popup to choose the address of the server. */
  readonly serverOpen = signal(false);
  /** The popup with the languages of the parser and its plugins. */
  readonly languagesOpen = signal(false);
}
