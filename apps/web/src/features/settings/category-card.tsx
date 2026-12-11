import { SpCategoryChangeSchema, type SpRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DateText, DatePicker, Dialog, DialogContent, Field, Figure, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchSp, fetchSpCategoryHistory, setSpCategory } from '@/api';
import { todayIso } from '@/shared/dates';
import { SpFlags } from '@/shared/sp-flags';
import { CategoryFields, type CategoryValue } from '../sps/category-fields';
import { Card, fieldError, useErrorToast } from './common';

/**
 * "Kategorija i PDV" (business 26.1, 19.3): the two flags, their dated history and a change that asks
 * "Od kog datuma?" (R-26.1.2). The past is never rewritten.
 */
export function CategoryCard({ spId, canEdit }: { spId: string; canEdit: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { data: sp } = useQuery({ queryKey: ['firm', 'sp', spId], queryFn: () => fetchSp(spId) });
  const { data: history } = useQuery({ queryKey: ['sp', spId, 'category-history'], queryFn: () => fetchSpCategoryHistory(spId) });
  if (!sp) return null;
  return (
    <Card
      title={t('category.title')}
      hint={t('category.hint')}
      actions={canEdit ? <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>{t('category.change')}</Button> : undefined}
    >
      <div className="flex flex-wrap items-center gap-3 text-[13.5px]">
        <SpFlags sp={sp} />
        <span className="font-medium">{t(`tax_regime.${sp.tax_regime}` as MessageKey)}</span>
        <span className="text-fg-muted">· {t(`pdv_status.${sp.pdv_status}` as MessageKey)}</span>
        {sp.pdv_number ? <Figure className="text-fg-muted">{sp.pdv_number}</Figure> : null}
      </div>
      {history && history.items.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-[12px] font-medium uppercase tracking-wide text-fg-muted">{t('category.history')}</p>
          <ul className="divide-y divide-line">
            {[...history.items].reverse().map((p) => (
              <li key={p.valid_from} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13px]">
                <span className="flex items-center gap-2"><SpFlags sp={p} />{t(`tax_regime.${p.tax_regime}` as MessageKey)}</span>
                <span className="text-fg-muted">
                  {t('category.since')} <DateText value={p.valid_from} />
                  {p.valid_to ? <> · {t('category.until')} <DateText value={p.valid_to} /></> : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {open ? <ChangeDialog sp={sp} onClose={() => setOpen(false)} /> : null}
    </Card>
  );
}

function ChangeDialog({ sp, onClose }: { sp: SpRow; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const onError = useErrorToast();
  const [value, setValue] = useState<CategoryValue>({ tax_regime: sp.tax_regime, pdv_status: sp.pdv_status, pdv_number: sp.pdv_number ?? '' });
  const [from, setFrom] = useState(todayIso());
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const save = useMutation({
    mutationFn: () => {
      const input = {
        tax_regime: value.tax_regime, pdv_status: value.pdv_status, valid_from: from, expected_version: sp.version,
        ...(value.pdv_status === 'IN_PDV' && value.pdv_number ? { pdv_number: value.pdv_number } : {}),
      };
      const parsed = SpCategoryChangeSchema.safeParse(input);
      if (!parsed.success) {
        setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), fieldError(t, i.message)])));
        return Promise.reject(new Error('invalid'));
      }
      return setSpCategory(sp.id, parsed.data);
    },
    onSuccess: () => {
      void qc.invalidateQueries();
      toast.success(t('category.saved'));
      onClose();
    },
    onError: (e) => { if (!(e instanceof Error && e.message === 'invalid')) onError(e); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('category.dialog_title')}
        footer={(
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>{t('common.save')}</Button>
          </>
        )}
      >
        <div className="flex flex-col gap-4">
          <CategoryFields value={value} onChange={(p) => setValue((v) => ({ ...v, ...p }))} errors={errors} withPdvDate={false} />
          <Field label={t('category.valid_from')} error={errors['valid_from']}>
            <DatePicker value={from} onChange={setFrom} placeholder={t('category.valid_from')} />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}
