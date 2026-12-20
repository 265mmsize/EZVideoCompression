import type { NasConnection, NasFileEntry } from '../../../shared/nas';

export interface NasFolderSnapshot {
  expanded: boolean;
  items: NasFileEntry[];
  offset: number | null;
  loaded: boolean;
}
export interface NasExplorerSnapshot {
  tree: Map<string, NasFolderSnapshot>;
  relative: string;
  address: string;
  entries: NasFileEntry[];
  offset: number | null;
  connected: boolean;
  history: { paths: string[]; index: number };
  search: string;
  sort: 'name' | 'size' | 'modified' | 'type';
  descending: boolean;
  view: 'details' | 'tiles';
  page: number;
  selected: string[];
  treeVisible: boolean;
}
interface SavedExplorer {
  root: string;
  snapshot: NasExplorerSnapshot;
  stale: boolean;
}

/** Private App lifetime only. No credentials or filesystem metadata are persisted to disk. */
export class NasWorkspaceSession {
  selectedId = '';
  private readonly explorers = new Map<string, SavedExplorer>();
  select(id: string): void {
    this.selectedId = id;
  }

  read(connection: NasConnection): SavedExplorer | undefined {
    const saved = this.explorers.get(connection.id);
    return saved?.root.toLowerCase() === connection.path.toLowerCase() ? saved : undefined;
  }

  write(connection: NasConnection, snapshot: NasExplorerSnapshot, stale: boolean): void {
    this.explorers.delete(connection.id);
    this.explorers.set(connection.id, { root: connection.path, snapshot, stale });
    // Retain the last three NAS views rather than accumulating every visited share.
    while (this.explorers.size > 3) {
      const oldest = this.explorers.keys().next().value;
      if (oldest === undefined) break;
      this.explorers.delete(oldest);
    }
  }

  invalidate(ids: string[]): void {
    for (const id of ids) {
      const saved = this.explorers.get(id);
      if (saved) {
        saved.stale = true;
        saved.snapshot.tree.clear();
      }
    }
  }

  reconcile(connections: NasConnection[]): void {
    for (const [id, saved] of this.explorers) {
      if (
        !connections.some(
          (value) => value.id === id && value.path.toLowerCase() === saved.root.toLowerCase(),
        )
      )
        this.explorers.delete(id);
    }
    if (!connections.some((value) => value.id === this.selectedId)) this.selectedId = '';
  }
}
