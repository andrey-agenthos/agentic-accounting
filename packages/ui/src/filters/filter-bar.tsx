import type { FilterChip, MatchMode } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { AmpersandIcon as Ampersand, ArrowLeft, ChevronRight, ListFilter, MergeIcon as Merge, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../cn';
import type { FilterFieldDef } from '../grid/definition';
import { useIsMobile } from '../use-media-query';
import { Button } from '../primitives/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '../primitives/command';
import { Popover, PopoverContent, PopoverTrigger, Sheet, SheetContent, Tooltip } from '../primitives/overlay';
import { chipText, FilterEditor, type EntityOptions } from './editors';

type Props = {
  fields: readonly FilterFieldDef[];
  chips: readonly FilterChip[];
  match: MatchMode;
  entities: EntityOptions;
  /** Chips owned by a fixed status tab are not shown. */
  hiddenFields?: readonly string[];
  onChange: (chips: FilterChip[], match: MatchMode) => void;
};

function upsert(chips: readonly FilterChip[], chip: FilterChip): FilterChip[] {
  const without = chips.filter((c) => c.field !== chip.field);
  return [...without, chip];
}

/** Field list, then the typed editor of the chosen field. Used in a popover (desktop) and a sheet (phone). */
function AddFilterPanel({ fields, chips, entities, onApply, initialField }: { fields: readonly FilterFieldDef[]; chips: readonly FilterChip[]; entities: EntityOptions; onApply: (c: FilterChip) => void; initialField?: string | undefined }) {
  const t = useT();
  const [fieldKey, setFieldKey] = useState<string | undefined>(initialField);
  const field = fields.find((f) => f.key === fieldKey);
  if (field) {
    return (
      <div className="flex flex-col gap-3 p-1">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" onClick={() => setFieldKey(undefined)} aria-label={t('filter.back')}>
            <ArrowLeft />
          </Button>
          <span className="text-[13px] font-semibold">{t(field.label)}</span>
        </div>
        <FilterEditor field={field} initial={chips.find((c) => c.field === field.key)} entities={entities} onApply={onApply} />
      </div>
    );
  }
  return (
    <Command>
      <CommandInput placeholder={t('filter.search_fields')} />
      <CommandList className="max-h-72">
        <CommandEmpty>{t('filter.no_values')}</CommandEmpty>
        {fields.map((f) => (
          <CommandItem key={f.key} value={t(f.label)} onSelect={() => setFieldKey(f.key)} className="py-2">
            <span className="flex-1">{t(f.label)}</span>
            {chips.some((c) => c.field === f.key) ? <span className="size-1.5 rounded-full bg-accent" /> : null}
            <ChevronRight className="size-4 text-fg-faint" />
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  );
}

export function FilterChipView({ chip, field, entities, onEdit, onRemove, onOpenMobile }: { chip: FilterChip; field: FilterFieldDef; entities: EntityOptions; onEdit: (c: FilterChip) => void; onRemove: () => void; onOpenMobile: () => void }) {
  const t = useT();
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const text = chipText(chip, field, t, entities);
  const body = (
    <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap" title={`${text.label}: ${text.value}`}>
      <span className="flex-none text-fg-muted">{text.label}</span>
      {text.count !== undefined ? (
        <span className="flex h-[18px] min-w-[18px] flex-none items-center justify-center rounded-full bg-accent px-1.5 font-figures text-[11px] font-medium text-accent-fg">{text.count}</span>
      ) : (
        <span className="truncate font-medium">{text.value}</span>
      )}
    </span>
  );
  const shell = 'inline-flex h-7 max-w-full min-w-0 items-center whitespace-nowrap gap-1 rounded-full border border-accent-line bg-accent-soft pl-2.5 pr-1 text-[12.5px]';
  const remove = (
    <button type="button" onClick={onRemove} aria-label={t('filter.remove')} className="flex size-5 flex-none items-center justify-center rounded-full text-fg-muted hover:bg-accent/15 hover:text-fg">
      <X className="size-3" />
    </button>
  );
  if (mobile) {
    return (
      <span className={shell}>
        <button type="button" className="min-w-0" onClick={onOpenMobile}>{body}</button>
        {remove}
      </span>
    );
  }
  return (
    <span className={shell}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="min-w-0">{body}</button>
        </PopoverTrigger>
        <PopoverContent className="w-72">
          <div className="p-1 text-[13px] font-semibold">{t(field.label)}</div>
          <div className="p-1">
            <FilterEditor field={field} initial={chip} entities={entities} onApply={(c) => { onEdit(c); setOpen(false); }} />
          </div>
        </PopoverContent>
      </Popover>
      {remove}
    </span>
  );
}

/** "+ Filter", the chips, and the match-any toggle. */
export function FilterBar({ fields, chips, match, entities, hiddenFields = [], onChange }: Props) {
  const t = useT();
  const mobile = useIsMobile();
  const [addOpen, setAddOpen] = useState(false);
  const [sheetField, setSheetField] = useState<string | undefined>();
  const visibleChips = chips.filter((c) => !hiddenFields.includes(c.field));
  const apply = (c: FilterChip) => { onChange(upsert(chips, c), match); setAddOpen(false); setSheetField(undefined); };

  const chipViews = visibleChips.map((chip) => {
    const field = fields.find((f) => f.key === chip.field);
    if (!field) return null;
    return (
      <FilterChipView
        key={chip.field}
        chip={chip}
        field={field}
        entities={entities}
        onEdit={apply}
        onRemove={() => onChange(chips.filter((c) => c.field !== chip.field), match)}
        onOpenMobile={() => { setSheetField(chip.field); setAddOpen(true); }}
      />
    );
  });

  const matchToggle =
    visibleChips.length > 1 ? (
      <div role="group" aria-label={t('filter.match_label')} className="inline-flex h-7 items-center rounded-md border border-line-strong p-0.5">
        {([['all', Ampersand, 'filter.match_all'], ['any', Merge, 'filter.match_any']] as const).map(([mode, Icon, label]) => (
          <Tooltip key={mode} content={t(label)}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t(label)}
              aria-pressed={match === mode}
              className={cn('size-6 rounded-sm', match === mode ? 'bg-accent-soft text-accent hover:bg-accent-soft' : 'text-fg-muted')}
              onClick={() => onChange([...chips], mode)}
            >
              <Icon />
            </Button>
          </Tooltip>
        ))}
      </div>
    ) : null;

  const trigger = (
    <Button variant="secondary" size="sm" className={cn(visibleChips.length > 0 && 'border-accent-line text-accent')}>
      {mobile ? <ListFilter /> : <Plus />}
      {t('filter.add')}
      {mobile && visibleChips.length > 0 ? <span className="ml-0.5 rounded-full bg-accent px-1.5 font-figures text-[11px] text-accent-fg">{visibleChips.length}</span> : null}
    </Button>
  );

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 max-md:no-scrollbar max-md:flex-nowrap max-md:overflow-x-auto">
        {/* On phones the chips live in the sheet (tech 11.11): in this narrow row they pushed the page wider than the screen. */}
        {mobile ? null : chipViews}
        {mobile ? (
          <Button variant="secondary" size="sm" onClick={() => { setSheetField(undefined); setAddOpen(true); }} className={cn(visibleChips.length > 0 && 'border-accent-line text-accent')}>
            <ListFilter />{t('filter.add')}
            {visibleChips.length > 0 ? <span className="ml-0.5 rounded-full bg-accent px-1.5 font-figures text-[11px] text-accent-fg">{visibleChips.length}</span> : null}
          </Button>
        ) : (
          <Popover open={addOpen} onOpenChange={setAddOpen}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            <PopoverContent className="w-72 p-0">
              <AddFilterPanel key={String(addOpen)} fields={fields} chips={chips} entities={entities} onApply={apply} />
            </PopoverContent>
          </Popover>
        )}
        {!mobile && matchToggle ? (
          <>
            <span aria-hidden className="mx-1 h-5 w-px flex-none bg-line-strong" />
            {matchToggle}
            <span aria-hidden className="mx-1 h-5 w-px flex-none bg-line-strong" />
          </>
        ) : null}
        {!mobile && visibleChips.length > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => onChange(chips.filter((c) => hiddenFields.includes(c.field)), 'all')}>
            {t('filter.clear_all')}
          </Button>
        ) : null}
      </div>
      {mobile ? (
        <Sheet open={addOpen} onOpenChange={(o) => { setAddOpen(o); if (!o) setSheetField(undefined); }}>
          <SheetContent
            title={t('filter.title')}
            footer={
              <Button variant="ghost" className="mr-auto" onClick={() => onChange(chips.filter((c) => hiddenFields.includes(c.field)), 'all')}>
                {t('filter.clear_all')}
              </Button>
            }
          >
            <div className="flex flex-col gap-3 p-3">
              {visibleChips.length > 0 ? <div className="flex flex-wrap gap-1.5">{chipViews}</div> : null}
              {matchToggle}
              <div className="rounded-md border border-line">
                <AddFilterPanel key={sheetField ?? 'list'} initialField={sheetField} fields={fields} chips={chips} entities={entities} onApply={apply} />
              </div>
            </div>
          </SheetContent>
        </Sheet>
      ) : null}
    </>
  );
}
