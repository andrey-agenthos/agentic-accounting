import type { SortKey } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { ArrowDown, ArrowDownUp, ArrowUp, Bookmark, Check, GripVertical, Pin, PinOff, Search, Settings, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '../cn';
import { Button } from '../primitives/button';
import { Input, RadioGroup, RadioItem, Switch } from '../primitives/form';
import { Dialog, DialogClose, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Popover, PopoverContent, PopoverTrigger, Sheet, SheetContent } from '../primitives/overlay';
import type { GridRow, ListDefinition, ListState } from './definition';
import type { SavedView } from './saved-views';
import type { ResolvedColumn } from './settings';

export function SearchBox({ q, placeholder, onCommit, className }: { q: string; placeholder: string; onCommit: (q: string) => void; className?: string }) {
  const t = useT();
  const [text, setText] = useState(q);
  const [prev, setPrev] = useState(q);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  if (q !== prev) {
    setPrev(q);
    setText(q);
  }
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-faint" />
      <Input
        ref={inputRef}
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-8 pl-8 pr-8 text-[13px]"
        onChange={(e) => {
          setText(e.target.value);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => onCommit(e.target.value), 300);
        }}
        onKeyDown={(e) => { if (e.key === 'Escape') { setText(''); onCommit(''); } }}
      />
      {text ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('search.clear')}
          className="absolute right-1 top-1/2 size-6 -translate-y-1/2 text-fg-faint"
          onClick={() => { setText(''); clearTimeout(timer.current); onCommit(''); inputRef.current?.focus(); }}
        >
          <X />
        </Button>
      ) : null}
    </div>
  );
}

export function ViewsMenu<Row extends GridRow>({
  definition,
  state,
  saved,
  onApply,
  onSave,
  onDelete,
}: {
  definition: ListDefinition<Row>;
  state: ListState;
  saved: readonly SavedView[];
  onApply: (v: { q: string; chips: SavedView['chips']; match: SavedView['match']; sort: readonly SortKey[] }) => void;
  onSave: (name: string) => void;
  onDelete: (id: string) => void;
}) {
  const t = useT();
  const [dialog, setDialog] = useState(false);
  const [name, setName] = useState('');
  const sig = (v: { q?: string; chips: readonly unknown[]; match?: string }) => JSON.stringify([v.q ?? '', v.chips, v.chips.length > 1 ? v.match ?? 'all' : 'all']);
  const current = sig({ q: state.q, chips: state.chips, match: state.match });
  const builtins = (definition.builtinViews ?? []).map((v) => ({ id: v.id, name: t(v.label), q: '', chips: [...v.chips], match: v.match ?? 'all', sort: [...(v.sort ?? [])], builtin: true }));
  const all = [...builtins, ...saved.map((v) => ({ ...v, builtin: false }))];
  const active = all.find((v) => sig(v) === current);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="sm" className={cn(active && 'border-accent-line text-accent')}>
            <Bookmark />
            <span className="max-w-32 truncate">{active ? active.name : t('views.title')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem onSelect={() => onApply({ q: '', chips: [], match: 'all', sort: definition.defaultSort })}>
            <span className="size-4" />
            {t('views.none')}
          </DropdownMenuItem>
          {builtins.length > 0 ? <DropdownMenuLabel>{t('views.builtin')}</DropdownMenuLabel> : null}
          {builtins.map((v) => (
            <DropdownMenuItem key={v.id} onSelect={() => onApply(v)}>
              {active?.id === v.id ? <Check className="!text-accent" /> : <span className="size-4" />}
              {v.name}
            </DropdownMenuItem>
          ))}
          {saved.length > 0 ? <DropdownMenuLabel>{t('views.mine')}</DropdownMenuLabel> : null}
          {saved.map((v) => (
            <DropdownMenuItem key={v.id} onSelect={() => onApply(v)}>
              {active?.id === v.id ? <Check className="!text-accent" /> : <span className="size-4" />}
              <span className="flex-1 truncate">{v.name}</span>
              <button type="button" aria-label={t('views.delete')} className="rounded-xs p-0.5 hover:bg-line" onClick={(e) => { e.stopPropagation(); onDelete(v.id); }}>
                <Trash2 className="!size-3.5" />
              </button>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => { setName(''); setDialog(true); }} disabled={state.chips.length === 0 && !state.q}>
            <Bookmark />
            {t('views.save')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent
          width="sm"
          title={t('views.save')}
          footer={
            <>
              <DialogClose asChild><Button variant="ghost">{t('common.cancel')}</Button></DialogClose>
              <Button variant="primary" disabled={!name.trim()} onClick={() => { onSave(name.trim()); setDialog(false); }}>{t('common.save')}</Button>
            </>
          }
        >
          <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onSave(name.trim()); setDialog(false); } }}>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('views.name')} />
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

const MAX_FROZEN = 3;

export type ColumnLayout = { key: string; visible: boolean; pinned: boolean };

/** Gear button + dialog. Edits are a draft; nothing changes in the table until "Apply". */
export function DisplayMenu<Row extends GridRow>({
  columns,
  primaryKey,
  onApply,
  onReset,
}: {
  columns: readonly ResolvedColumn<Row>[];
  primaryKey: string;
  onApply: (layout: ColumnLayout[]) => void;
  onReset: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="icon-sm" className="size-8" aria-label={t('display.title')} onClick={() => setOpen(true)}>
        <Settings />
      </Button>
      {open ? (
        <SettingsDialog
          columns={columns}
          primaryKey={primaryKey}
          onClose={() => setOpen(false)}
          onApply={(l) => { onApply(l); setOpen(false); }}
          onReset={() => { onReset(); setOpen(false); }}
        />
      ) : null}
    </>
  );
}

function SettingsDialog<Row extends GridRow>({
  columns,
  primaryKey,
  onClose,
  onApply,
  onReset,
}: {
  columns: readonly ResolvedColumn<Row>[];
  primaryKey: string;
  onClose: () => void;
  onApply: (layout: ColumnLayout[]) => void;
  onReset: () => void;
}) {
  const t = useT();
  const headers = new Map(columns.map((c) => [c.def.key, c.def.header]));
  const [draft, setDraft] = useState<ColumnLayout[]>(() =>
    [...columns.filter((c) => c.pinned === 'left'), ...columns.filter((c) => c.pinned !== 'left')].map((c) => ({ key: c.def.key, visible: c.visible, pinned: c.pinned === 'left' })),
  );
  const [dragKey, setDragKey] = useState<string | undefined>();
  const frozen = draft.filter((c) => c.pinned);
  const others = draft.filter((c) => !c.pinned);

  const moveTo = (key: string, toIndex: number) =>
    setDraft((d) => {
      const from = d.findIndex((c) => c.key === key);
      if (from < 0 || from === toIndex) return d;
      const next = [...d];
      const [item] = next.splice(from, 1);
      next.splice(toIndex, 0, item!);
      return next;
    });
  const step = (key: string, delta: -1 | 1, group: readonly ColumnLayout[]) => {
    const neighbour = group[group.findIndex((c) => c.key === key) + delta];
    if (neighbour) moveTo(key, draft.findIndex((c) => c.key === neighbour.key));
  };
  const toggle = (key: string) => setDraft((d) => d.map((c) => (c.key === key ? { ...c, visible: !c.visible } : c)));
  const pin = (key: string, on: boolean) =>
    setDraft((d) => {
      const without = d.filter((c) => c.key !== key);
      const item = { ...d.find((c) => c.key === key)!, pinned: on };
      const pinnedCount = without.filter((c) => c.pinned).length;
      without.splice(pinnedCount, 0, item);
      return without;
    });
  const overRow = (targetKey: string) => {
    if (!dragKey || dragKey === targetKey) return;
    const from = draft.find((c) => c.key === dragKey);
    const to = draft.find((c) => c.key === targetKey);
    if (!from || !to || from.pinned !== to.pinned) return;
    moveTo(dragKey, draft.findIndex((c) => c.key === targetKey));
  };

  const row = (c: ColumnLayout, group: readonly ColumnLayout[]) => {
    const i = group.indexOf(c);
    const locked = c.key === primaryKey;
    return (
      <li
        key={c.key}
        draggable
        onDragStart={() => setDragKey(c.key)}
        onDragEnd={() => setDragKey(undefined)}
        onDragOver={(e) => { e.preventDefault(); overRow(c.key); }}
        onDrop={(e) => e.preventDefault()}
        className={cn(
          'flex items-center gap-2 rounded-lg border border-line bg-surface py-1.5 pl-2 pr-3 transition-colors',
          dragKey === c.key && 'border-dashed border-line-strong bg-subtle [&>*]:invisible',
        )}
      >
        <GripVertical className="size-4 shrink-0 cursor-grab text-fg-faint" />
        <span className={cn('min-w-0 flex-1 truncate text-[14px]', !c.visible && 'text-fg-faint')}>{t(headers.get(c.key)!)}</span>
        <Button variant="ghost" size="icon-sm" disabled={i === 0} aria-label={t('display.move_up')} onClick={() => step(c.key, -1, group)}><ArrowUp /></Button>
        <Button variant="ghost" size="icon-sm" disabled={i === group.length - 1} aria-label={t('display.move_down')} onClick={() => step(c.key, 1, group)}><ArrowDown /></Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn(c.pinned && 'text-accent')}
          disabled={!c.pinned && frozen.length >= MAX_FROZEN}
          aria-label={t(c.pinned ? 'grid.unpin' : 'grid.pin_left')}
          onClick={() => pin(c.key, !c.pinned)}
        >
          {c.pinned ? <PinOff /> : <Pin />}
        </Button>
        <Switch checked={c.visible} disabled={locked} onCheckedChange={() => toggle(c.key)} aria-label={t(headers.get(c.key)!)} />
      </li>
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('display.title')}
        description={t('display.description', { max: MAX_FROZEN })}
        footer={
          <>
            <Button variant="ghost" className="mr-auto" onClick={onReset}>{t('display.reset')}</Button>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={() => onApply(draft)}>{t('display.apply')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <div className="mb-2 text-[12.5px] text-fg-muted">{t('display.frozen', { count: frozen.length, max: MAX_FROZEN })}</div>
            <ul className="flex flex-col gap-2">{frozen.map((c) => row(c, frozen))}</ul>
          </div>
          <div className="border-t border-line pt-4">
            <div className="mb-2 text-[12.5px] text-fg-muted">{t('display.other')}</div>
            <ul className="flex flex-col gap-2">{others.map((c) => row(c, others))}</ul>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Phone sort sheet: one radio list of "column, direction". */
export function SortSheet<Row extends GridRow>({ definition, sort, onChange }: { definition: ListDefinition<Row>; sort: readonly SortKey[]; onChange: (s: SortKey[]) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const sortable = definition.columns.filter((c) => c.sortable);
  const current = sort[0] ? `${sort[0].field}:${sort[0].direction}` : '';
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)} aria-label={t('sort.title')}>
        <ArrowDownUp />
        {t('sort.title')}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent title={t('sort.title')}>
          <RadioGroup value={current} onValueChange={(v) => { const [field, direction] = v.split(':'); onChange([{ field: field!, direction: direction as 'asc' | 'desc' }]); setOpen(false); }} className="flex flex-col p-2">
            {sortable.flatMap((c) =>
              (['asc', 'desc'] as const).map((d) => (
                <label key={`${c.key}:${d}`} className="flex items-center gap-3 rounded-md px-3 py-3 text-[14px] active:bg-hover">
                  <RadioItem value={`${c.key}:${d}`} />
                  <span className="flex-1">{t(c.header)}</span>
                  <span className="text-[12px] text-fg-faint">{t(d === 'asc' ? 'sort.asc' : 'sort.desc')}</span>
                </label>
              )),
            )}
          </RadioGroup>
        </SheetContent>
      </Sheet>
    </>
  );
}
