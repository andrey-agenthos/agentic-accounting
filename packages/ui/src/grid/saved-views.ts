import type { FilterChip, MatchMode, SortKey } from '@sp/contracts';

export type SavedView = {
  id: string;
  name: string;
  q: string;
  chips: FilterChip[];
  match: MatchMode;
  sort: SortKey[];
};

/**
 * Saved filter views port. The MVP spec stores them server-side (shared with teammates); until the API exists
 * this adapter keeps them in localStorage. Swapping it means passing a server-backed store, nothing else changes.
 */
export interface SavedViewsStore {
  list(tableKey: string): SavedView[];
  save(tableKey: string, view: SavedView): void;
  remove(tableKey: string, id: string): void;
}

export class LocalSavedViewsStore implements SavedViewsStore {
  private k = (tableKey: string) => `sp.views.v1:${tableKey}`;
  list(tableKey: string): SavedView[] {
    try {
      return JSON.parse(window.localStorage.getItem(this.k(tableKey)) ?? '[]') as SavedView[];
    } catch {
      return [];
    }
  }
  save(tableKey: string, view: SavedView): void {
    const next = [...this.list(tableKey).filter((v) => v.id !== view.id), view];
    try {
      window.localStorage.setItem(this.k(tableKey), JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }
  remove(tableKey: string, id: string): void {
    try {
      window.localStorage.setItem(this.k(tableKey), JSON.stringify(this.list(tableKey).filter((v) => v.id !== id)));
    } catch {
      /* ignore */
    }
  }
}
