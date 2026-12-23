import { ApiError } from '@sp/api-client';
import type { FormRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Tooltip, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileCode, FileText, Receipt } from 'lucide-react';
import { downloadForm, downloadSlips, listForms, saveFormFile } from '@/api';
import { useCan } from '../statements/use-role';

/** PDF / XML / amended-return buttons of one obligation's form (business 10.3 to 10.5). */
export function FormDownloads({ spId, obligationId, form }: { spId: string; obligationId: string; form: Pick<FormRow, 'missing' | 'changed_after_download'> | undefined }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const run = useMutation({
    mutationFn: (v: { format: 'PDF' | 'XML' | 'SLIPS'; returnType: 'O' | 'I' }) => (v.format === 'SLIPS' ? downloadSlips(spId, obligationId) : downloadForm(spId, obligationId, v.format, v.returnType)),
    onSuccess: (file) => { saveFormFile(file); void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast(t('forms.downloaded')); },
    onError: (e) => toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')),
  });
  if (!can('forms:download')) return null;
  const missing = form?.missing ?? [];
  const blocked = missing.length > 0 || run.isPending;
  return (
    <div className="flex flex-col gap-2">
      {missing.length > 0 ? (
        <p className="text-[12.5px] text-st-warning">{t('forms.missing', { fields: missing.map((f) => t(`forms.field.${f}` as MessageKey)).join(', ') })}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={blocked} onClick={() => run.mutate({ format: 'PDF', returnType: 'O' })}><FileText />{t('forms.download_pdf')}</Button>
        <Button variant="secondary" disabled={blocked} onClick={() => run.mutate({ format: 'XML', returnType: 'O' })}><FileCode />{t('forms.download_xml')}</Button>
        <Button variant="secondary" disabled={blocked} onClick={() => run.mutate({ format: 'SLIPS', returnType: 'O' })}><Receipt />{t('forms.download_slips')}</Button>
        {form?.changed_after_download ? (
          <Button variant="secondary" disabled={blocked} onClick={() => run.mutate({ format: 'XML', returnType: 'I' })}><Download />{t('forms.download_amended')}</Button>
        ) : null}
      </div>
      <p className="text-[12px] text-fg-faint">{t('forms.layout_note')}</p>
    </div>
  );
}

/**
 * The same downloads as a compact menu for one obligation line (the entrepreneur panel, business 6.2 and 6.7.2): PDF, XML and
 * payment slips, with the missing data named in the tooltip while the form cannot be built. Only for the tax and contributions returns.
 */
export function ObligationFormsMenu({ spId, obligation }: { spId: string; obligation: { id: string; kind: string; period: string } }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const form = obligation.kind === 'CONTRIBUTIONS' ? '1002' : obligation.kind === 'INCOME_TAX' ? '1007' : null;
  const [year, month] = obligation.period.split('-').map(Number);
  const { data } = useQuery({
    queryKey: ['sp', spId, 'obligation-form', obligation.id],
    queryFn: () => listForms(spId, { first: 1, filter: { and: [{ period_year: { eq: year } }, { period_month: { eq: month } }, { form: { eq: form } }] } }),
    enabled: !!form && can('forms:download'),
  });
  const row = data?.items[0];
  const taxObligationId = row?.obligation_id;
  const run = useMutation({
    // The line is a charge of the month (`obligation`); the form belongs to the tax obligation behind it, which has its own id.
    mutationFn: (v: { format: 'PDF' | 'XML' | 'SLIPS'; returnType: 'O' | 'I' }) => (v.format === 'SLIPS' ? downloadSlips(spId, taxObligationId!) : downloadForm(spId, taxObligationId!, v.format, v.returnType)),
    onSuccess: (file) => { saveFormFile(file); void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast(t('forms.downloaded')); },
    onError: (e) => toast.error(t(e instanceof ApiError ? (e.messageKey as MessageKey) : 'errors.INTERNAL')),
  });
  // No form of that month (the tax obligation is not calculated): nothing to download.
  if (!form || !can('forms:download') || (data && !row)) return null;
  const missing = row?.missing ?? [];
  const blocked = !taxObligationId || missing.length > 0 || run.isPending;
  const trigger = (
    <Button variant="ghost" size="sm" disabled={blocked} aria-label={`${t('forms.download')} · ${t(`obligation.kind.${obligation.kind}` as MessageKey)}`}>
      <Download />{t('forms.download')}
    </Button>
  );
  return missing.length > 0 ? (
    <Tooltip content={t('forms.missing', { fields: missing.map((f) => t(`forms.field.${f}` as MessageKey)).join(', ') })}><span className="inline-flex">{trigger}</span></Tooltip>
  ) : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => run.mutate({ format: 'PDF', returnType: 'O' })}><FileText />{t('forms.download_pdf')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run.mutate({ format: 'XML', returnType: 'O' })}><FileCode />{t('forms.download_xml')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run.mutate({ format: 'SLIPS', returnType: 'O' })}><Receipt />{t('forms.download_slips')}</DropdownMenuItem>
        {row?.changed_after_download ? <DropdownMenuItem onSelect={() => run.mutate({ format: 'XML', returnType: 'I' })}><Download />{t('forms.download_amended')}</DropdownMenuItem> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
