import { ApiError } from '@sp/api-client';
import { CATEGORY_COLORS, type CategoryColor, type ExpenseCategory, type KrColumn } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useI18n } from '@sp/messages/react';
import {
  Button, Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, Input, Select, Sheet, SheetContent,
  StatusBadge, Switch, Textarea, toast,
} from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import { archiveCategory, createCategory, fetchFirmCategories, mergeCategory, restoreCategory, updateCategory } from '@/api';
import { PICKABLE_COLUMNS, krColumnLabel, percentToShare, shareToPercent } from './book-fields';
import { COLOR_TONE } from './categories';

const DEFAULT_COLUMN = 'default';
import { errorText } from '@/shared/error-text';

export type CategoriesState = { manage: boolean; cat: string | undefined; merge: string | undefined };
type Props = CategoriesState & { spId: string; onChange: (patch: Partial<CategoriesState>) => void };

function useRefresh(spId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['firm-categories'] });
    void qc.invalidateQueries({ queryKey: ['sp', spId] });
  };
}
const fail = (t: (k: MessageKey) => string) => (e: unknown) => toast.error(errorText(t, e));

function EditDialog({ spId, category, onClose }: { spId: string; category: ExpenseCategory | undefined; onClose: () => void }) {
  const { t } = useI18n();
  const refresh = useRefresh(spId);
  const [nameBa, setNameBa] = useState(category?.name_ba ?? '');
  const [nameEn, setNameEn] = useState(category?.name_en ?? '');
  const [description, setDescription] = useState(category?.description ?? '');
  const [color, setColor] = useState<CategoryColor>(category?.color ?? 'slate');
  const [onlyThisSp, setOnlyThisSp] = useState(false);
  // Expense-book defaults (business 26.6): used for SPs that keep business books.
  const [bookColumn, setBookColumn] = useState<string>(category?.book_column ?? DEFAULT_COLUMN);
  const [sharePct, setSharePct] = useState(shareToPercent(category?.deductible_share));
  const share = percentToShare(sharePct);
  const book = { book_column: bookColumn === DEFAULT_COLUMN ? null : (bookColumn as KrColumn), deductible_share: share ?? null };
  const save = useMutation({
    mutationFn: () =>
      category
        ? updateCategory(category, { name_ba: nameBa, name_en: nameEn, description, color, ...book })
        : createCategory({ name_ba: nameBa, name_en: nameEn, description, color, sp_id: onlyThisSp ? spId : null, ...book }),
    onSuccess: () => { refresh(); toast.success(t('categories.saved')); onClose(); },
    onError: fail(t),
  });
  const valid = nameBa.trim() !== '' && nameEn.trim() !== '' && share !== undefined;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="sm"
        title={t(category ? 'categories.edit_title' : 'categories.new_title')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>{t('common.save')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t('categories.name_ba')}><Input autoFocus value={nameBa} onChange={(e) => setNameBa(e.target.value)} /></Field>
          <Field label={t('categories.name_en')}><Input value={nameEn} onChange={(e) => setNameEn(e.target.value)} /></Field>
          <Field label={t('categories.description')} hint={t('categories.description_hint')}><Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <Field label={t('categories.color')}>
            <Select value={color} onValueChange={(v) => setColor(v as CategoryColor)} options={CATEGORY_COLORS.map((c) => ({ value: c, label: <StatusBadge tone={COLOR_TONE[c]}>{t(`category_color.${c}`)}</StatusBadge> }))} />
          </Field>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <Field label={t('categories.book_column')} hint={t('categories.book_hint')}>
              <Select
                value={bookColumn}
                onValueChange={setBookColumn}
                options={[{ value: DEFAULT_COLUMN, label: t('categories.book_column_default') }, ...PICKABLE_COLUMNS.map((c) => ({ value: c, label: t(krColumnLabel(c)) }))]}
              />
            </Field>
            <Field label={t('categories.share')} error={share === undefined ? t('expense_form.err_share') : undefined}>
              <Input inputMode="decimal" className="text-right font-figures" placeholder="100" value={sharePct} onChange={(e) => setSharePct(e.target.value)} />
            </Field>
          </div>
          {!category ? (
            <label className="flex items-center justify-between gap-3 text-[13.5px]">
              <span>{t('categories.only_this_sp')}</span>
              <Switch checked={onlyThisSp} onCheckedChange={setOnlyThisSp} />
            </label>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MergeDialog({ spId, source, all, onClose }: { spId: string; source: ExpenseCategory; all: ExpenseCategory[]; onClose: () => void }) {
  const { t, locale } = useI18n();
  const refresh = useRefresh(spId);
  const targets = all.filter((c) => !c.code && !c.archived && c.id !== source.id && (source.sp_id !== null || c.sp_id === null) && (c.sp_id === null || c.sp_id === source.sp_id));
  const [into, setInto] = useState<string>();
  const merge = useMutation({
    mutationFn: () => mergeCategory(source, into!),
    onSuccess: (r) => { refresh(); toast.success(t('categories.merged', { count: r.moved_expenses })); onClose(); },
    onError: fail(t),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        width="sm"
        title={t('categories.merge_title', { name: locale === 'en' ? source.name_en : source.name_ba })}
        description={t('categories.merge_body')}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button disabled={!into || merge.isPending} onClick={() => merge.mutate()}>{t('categories.merge')}</Button>
          </>
        }
      >
        <Field label={t('categories.merge_into')}>
          <Select value={into} onValueChange={setInto} placeholder={t('categories.merge_pick')} options={targets.map((c) => ({ value: c.id, label: locale === 'en' ? c.name_en : c.name_ba }))} />
        </Field>
      </DialogContent>
    </Dialog>
  );
}

/** Firm category management (business 14.2): create, rename, recolor, archive, restore, merge. State lives in the URL. */
export function CategoriesSheet({ spId, manage, cat, merge, onChange }: Props) {
  const { t, locale } = useI18n();
  const refresh = useRefresh(spId);
  const { data: items = [] } = useQuery({ queryKey: ['firm-categories'], queryFn: fetchFirmCategories, enabled: manage });
  const business = items.filter((c) => !c.code);
  const edit = cat && cat !== 'new' ? business.find((c) => c.id === cat) : undefined;
  const mergeSource = merge ? business.find((c) => c.id === merge) : undefined;
  const archive = useMutation({
    mutationFn: (c: ExpenseCategory) => (c.archived ? restoreCategory(c) : archiveCategory(c)),
    onSuccess: refresh,
    onError: fail(t),
  });
  return (
    <>
      <Sheet open={manage} onOpenChange={(o) => !o && onChange({ manage: false, cat: undefined, merge: undefined })}>
        <SheetContent
          title={t('categories.title')}
          description={t('categories.subtitle')}
          actions={<Button size="sm" variant="secondary" onClick={() => onChange({ cat: 'new' })}><Plus />{t('categories.new')}</Button>}
        >
          <ul className="flex flex-col divide-y divide-line px-5">
            {business.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <StatusBadge tone={COLOR_TONE[c.color]}>{locale === 'en' ? c.name_en : c.name_ba}</StatusBadge>
                    {c.archived ? <span className="text-[12px] text-fg-faint">{t('categories.archived')}</span> : null}
                    {c.sp_id ? <span className="text-[12px] text-fg-faint">{t('categories.sp_only')}</span> : null}
                  </div>
                  {c.description ? <div className="mt-1 truncate text-[12.5px] text-fg-muted">{c.description}</div> : null}
                </div>
                <div className="flex flex-none items-center gap-2 text-[12.5px] text-fg-muted">
                  <span className="font-figures">{t('categories.used', { count: c.expense_count })}</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={t('common.more')}><MoreHorizontal /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem onSelect={() => onChange({ cat: c.id })}>{t('categories.edit')}</DropdownMenuItem>
                      {!c.archived ? <DropdownMenuItem onSelect={() => onChange({ merge: c.id })}>{t('categories.merge')}</DropdownMenuItem> : null}
                      <DropdownMenuItem onSelect={() => archive.mutate(c)}>{t(c.archived ? 'categories.restore' : 'categories.archive')}</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </li>
            ))}
          </ul>
        </SheetContent>
      </Sheet>
      {cat === 'new' || edit ? <EditDialog key={cat} spId={spId} category={edit} onClose={() => onChange({ cat: undefined })} /> : null}
      {mergeSource ? <MergeDialog spId={spId} source={mergeSource} all={items} onClose={() => onChange({ merge: undefined })} /> : null}
    </>
  );
}
