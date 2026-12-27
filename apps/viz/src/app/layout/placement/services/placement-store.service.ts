import { Injectable } from '@angular/core';

import type { Point } from '../../clusters/operations/cluster-bounds';
import type { PlacementWire } from '../operations/placement-wire';

const DATABASE = 'code-viewer-placements';
const STORE = 'placements';
/** Where the nodes of each project stood when it was last shown, whatever laid them out. */
const POSITIONS = 'positions';
/** The placements kept, the most recently used: the oldest are dropped past this many. */
const KEPT = 40;

interface Entry {
  key: string;
  wire: PlacementWire;
  used: number;
}

/**
 * The placements worked out before, kept in the browser (IndexedDB) from one session to the next: by what they are the
 * placement of (`exact`: the graph and the settings), and, per project and kind of layout, the last one (`latest`), to
 * take a layout on from after the settings changed; and where the nodes of each project stood when it was last shown,
 * to draw them there at once when it is opened again. Nothing is kept where the browser has no IndexedDB.
 */
@Injectable({ providedIn: 'root' })
export class PlacementStoreService {
  private database: Promise<IDBDatabase | null> | null = null;

  private open(): Promise<IDBDatabase | null> {
    this.database ??= new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      try {
        const request = indexedDB.open(DATABASE, 2);
        request.onupgradeneeded = () => {
          for (const name of [STORE, POSITIONS]) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name, { keyPath: 'key' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.database;
  }

  async get(key: string): Promise<PlacementWire | null> {
    const database = await this.open();
    if (!database) return null;
    const entry = await new Promise<Entry | undefined>((resolve) => {
      try {
        const request = database.transaction(STORE, 'readonly').objectStore(STORE).get(key);
        request.onsuccess = () => resolve(request.result as Entry | undefined);
        request.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
    if (!entry) return null;
    void this.put(key, entry.wire);
    return entry.wire;
  }

  /** Keeps `wire` under each of `keys`, then drops the placements used the longest ago. */
  async put(keys: string | readonly string[], wire: PlacementWire): Promise<void> {
    const database = await this.open();
    if (!database) return;
    const used = Date.now();
    await new Promise<void>((resolve) => {
      try {
        const transaction = database.transaction(STORE, 'readwrite');
        const store = transaction.objectStore(STORE);
        for (const key of typeof keys === 'string' ? [keys] : keys) store.put({ key, wire, used } satisfies Entry);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => resolve();
        transaction.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    await this.prune(database);
  }

  /** Where the nodes of `project` stood when it was last shown, null when it never was. */
  async positions(project: string): Promise<ReadonlyMap<string, Point> | null> {
    const database = await this.open();
    if (!database) return null;
    return new Promise((resolve) => {
      try {
        const request = database.transaction(POSITIONS, 'readonly').objectStore(POSITIONS).get(project);
        request.onsuccess = () => resolve((request.result as { positions: ReadonlyMap<string, Point> } | undefined)?.positions ?? null);
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  /** Keeps where the nodes of `project` stand now. */
  async keepPositions(project: string, positions: ReadonlyMap<string, Point>): Promise<void> {
    const database = await this.open();
    if (!database) return;
    try {
      database.transaction(POSITIONS, 'readwrite').objectStore(POSITIONS).put({ key: project, positions, used: Date.now() });
    } catch {
      // the positions are a convenience: the layout is worked out again without them
    }
  }

  private async prune(database: IDBDatabase): Promise<void> {
    await new Promise<void>((resolve) => {
      try {
        const transaction = database.transaction(STORE, 'readwrite');
        const store = transaction.objectStore(STORE);
        const ages: { key: string; used: number }[] = [];
        const cursor = store.openCursor();
        cursor.onsuccess = () => {
          const at = cursor.result;
          if (at) {
            const { key, used } = at.value as Entry;
            ages.push({ key, used });
            at.continue();
            return;
          }
          ages.sort((a, b) => b.used - a.used);
          for (const { key } of ages.slice(KEPT)) store.delete(key);
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => resolve();
        transaction.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
