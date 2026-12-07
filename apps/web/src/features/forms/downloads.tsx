import { ApiError } from '@sp/api-client';
import type { FormRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, toast } from '@sp/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, FileCode, FileText, Receipt } from 'lucide-react';
import { downloadForm, downloadSlips, saveFormFile } from '@/api';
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
