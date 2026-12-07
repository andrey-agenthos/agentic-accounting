import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Density, GridColumn, GridRow } from './definition';

/** What is stored per user, firm and table (tech spec 07 §7.7). Filters and views are NOT here. */
export type TableSettings = {
  v: 1;
  columns: { id: string; width?: number; visible?: boolean; pinned?: 'left' | 'right' | null }[];
  density: Density;
  sort?: { field: string; direction: 'asc' | 'desc' }[];
};

export type SettingsKey = { userId: string; firmId: string; tableKey: string };

/** THE replaceable port: localStorage now, a server adapter later, no change in the grid. */
export interface TableSettingsStorage {
  get(key: SettingsKey): Promise<TableSettings | undefined>;
  /** Optional synchronous read so the first paint already has the user's layout. */
  getSync?(key: SettingsKey): TableSettings | undefined;
  set(key: SettingsKey, value: TableSettings): Promise<void>;
  remove(key: SettingsKey): Promise<void>;
}

const storageKey = (k: SettingsKey) => `sp.table.v1:${k.userId}:${k.firmId}:${k.tableKey}`;

export class LocalStorageAdapter implements TableSettingsStorage {
  private memory = new Map<string, TableSettings>();

  getSync(key: SettingsKey): TableSettings | undefined {
    const k = storageKey(key);
    try {
      const raw = window.localStorage.getItem(k);
      if (raw) return JSON.parse(raw) as TableSettings;
    } catch {
      /* storage disabled or corrupt: fall back to memory */
    }
    return this.memory.get(k);
  }
  get(key: SettingsKey) {
    return Promise.resolve(this.getSync(key));
  }
  set(key: SettingsKey, value: TableSettings) {
    const k = storageKey(key);
    this.memory.set(k, value);
    try {
      window.localStorage.setItem(k, JSON.stringify(value));
    } catch {
      /* quota exceeded or disabled: settings live for the session only */
    }
    return Promise.resolve();
  }
  remove(key: SettingsKey) {
    const k = storageKey(key);
    this.memory.delete(k);
    try {
      window.localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
    return Promise.resolve();
  }
}

type Ctx = { storage: TableSettingsStorage; userId: string; firmId: string };
const SettingsCtx = createContext<Ctx | null>(null);

/** Mounted once in the app shell. No component touches localStorage directly. */
export function TableSettingsProvider({
  storage,
  userId,
  firmId,
  children,
}: {
  storage: TableSettingsStorage;
  userId: string;
  firmId: string;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ storage, userId, firmId }), [storage, userId, firmId]);
  return <SettingsCtx.Provider value={value}>{children}</SettingsCtx.Provider>;
}

export type ResolvedColumn<Row extends GridRow = GridRow> = {
  def: GridColumn<Row>;
  width: number;
  visible: boolean;
  pinned: 'left' | 'right' | undefined;
};

function defaults(columns: readonly GridColumn<never>[]): TableSettings {
  return {
    v: 1,
    density: 'compact',
    columns: columns.map((c) => ({ id: c.key, width: c.width.default, visible: !c.hidden, pinned: c.pinned ?? null })),
  };
}

/** Reconcile saved settings with the current definition (tech spec 07 §7.7): drop unknown ids, append new, clamp widths. */
function reconcile(saved: TableSettings | undefined, columns: readonly GridColumn<never>[]): TableSettings {
  const base = defaults(columns);
  if (!saved || saved.v !== 1) return base;
  const byId = new Map(columns.map((c) => [c.key, c]));
  const kept = saved.columns.filter((c) => byId.has(c.id));
  const known = new Set(kept.map((c) => c.id));
  const added = base.columns.filter((c) => !known.has(c.id));
  const merged = [...kept, ...added].map((c) => {
    const def = byId.get(c.id)!;
    const width = Math.min(def.width.max ?? 800, Math.max(def.width.min, c.width ?? def.width.default));
    return { ...c, width };
  });
  // Row density has no UI any more: every table uses the compact default, whatever an older save says.
  return { ...saved, density: base.density, columns: merged };
}

export function useTableSettings<Row extends GridRow>(tableKey: string, columns: readonly GridColumn<Row>[]) {
  const ctx = useContext(SettingsCtx);
  if (!ctx) throw new Error('TableSettingsProvider missing');
  const key = useMemo<SettingsKey>(() => ({ userId: ctx.userId, firmId: ctx.firmId, tableKey }), [ctx.userId, ctx.firmId, tableKey]);
  const cols = columns as readonly GridColumn<never>[];
  const [settings, setSettings] = useState<TableSettings>(() => reconcile(ctx.storage.getSync?.(key), cols));
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void ctx.storage.get(key).then((saved) => {
      if (!cancelled) setSettings(reconcile(saved, cols));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read only when the scope changes
  }, [key]);

  const persist = useCallback(
    (next: TableSettings) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void ctx.storage.set(key, next), 300);
    },
    [ctx.storage, key],
  );

  const update = useCallback(
    (fn: (s: TableSettings) => TableSettings) => {
      setSettings((prev) => {
        const next = fn(prev);
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const resolved: ResolvedColumn<Row>[] = useMemo(() => {
    const byId = new Map(columns.map((c) => [c.key, c]));
    return settings.columns
      .map((c) => {
        const def = byId.get(c.id);
        if (!def) return undefined;
        return {
          def,
          width: c.width ?? def.width.default,
          visible: c.visible ?? true,
          pinned: c.pinned ?? undefined,
        } satisfies ResolvedColumn<Row>;
      })
      .filter((c): c is ResolvedColumn<Row> => c !== undefined);
  }, [settings, columns]);

  return {
    settings,
    columns: resolved,
    setColumnWidth: (id: string, width: number) => update((s) => ({ ...s, columns: s.columns.map((c) => (c.id === id ? { ...c, width } : c)) })),
    toggleVisible: (id: string) => update((s) => ({ ...s, columns: s.columns.map((c) => (c.id === id ? { ...c, visible: !(c.visible ?? true) } : c)) })),
    setPinned: (id: string, pinned: 'left' | 'right' | null) => update((s) => ({ ...s, columns: s.columns.map((c) => (c.id === id ? { ...c, pinned } : c)) })),
    moveColumn: (id: string, toIndex: number) =>
      update((s) => {
        const from = s.columns.findIndex((c) => c.id === id);
        if (from < 0) return s;
        const next = [...s.columns];
        const [item] = next.splice(from, 1);
        next.splice(Math.max(0, Math.min(next.length, toIndex)), 0, item!);
        return { ...s, columns: next };
      }),
    applyLayout: (layout: readonly { key: string; visible: boolean; pinned: boolean }[]) =>
      update((s) => {
        const byId = new Map(s.columns.map((c) => [c.id, c]));
        return {
          ...s,
          columns: layout.flatMap((l) => {
            const c = byId.get(l.key);
            return c ? [{ ...c, visible: l.visible, pinned: l.pinned ? ('left' as const) : null }] : [];
          }),
        };
      }),
    setDensity: (density: Density) => update((s) => ({ ...s, density })),
    reset: () => {
      void ctx.storage.remove(key);
      setSettings(defaults(cols));
    },
  };
}
