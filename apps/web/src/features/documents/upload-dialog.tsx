import { ApiError } from '@sp/api-client';
import { DOCUMENT_KINDS, OCR_MAX_FILES, OCR_MAX_FILE_MB, OCR_MAX_PAGES, type DocumentKind, type DocumentRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Dialog, DialogContent, FileDrop, RadioGroup, RadioItem, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp } from 'lucide-react';
import { useState } from 'react';
import { markManual, quoteScan, scanDocuments, uploadDocuments } from '@/api';
import { errorText } from '@/shared/error-text';

const TONES = { UPLOADED: 'info', FAILED: 'danger', DUPLICATE: 'warning' } as const;

/**
 * Upload, then the mandatory cost confirmation (business 9.3): nothing is scanned, and no page of the allowance spent, until the user
 * presses "Skeniraj" on the exact cost. Open state is `?new` in the URL; the picked files and their registration are
 * the transient steps of this one dialog. `single` takes one file and `reviewAfterScan` opens it once the scan has started, so
 * the user who came for one invoice ends at its review form; `onOpenDocument` then replaces `onClose`.
 */
export function UploadDialog({ spId, open, onClose, onOpenDocument, initialKind, fixedKind = false, single = false, reviewAfterScan = false }: {
  spId: string; open: boolean; onClose: () => void; onOpenDocument: (id: string) => void; initialKind?: DocumentKind;
  /** The kind is known from where the dialog was opened: it is not asked. */
  fixedKind?: boolean; single?: boolean; reviewAfterScan?: boolean;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [kind, setKind] = useState<DocumentKind>(initialKind ?? 'SUPPLIER_BILL');
  const [rows, setRows] = useState<DocumentRow[]>([]);
  const reset = () => { setRows([]); onClose(); };
  const openDocument = (id: string) => { setRows([]); onOpenDocument(id); };
  const fail = (e: unknown) => toast.error(errorText(t, e));

  const ready = rows.filter((r) => r.status === 'UPLOADED');
  const scannable = ready.filter((r) => (r.page_count ?? 0) <= OCR_MAX_PAGES);
  const quote = useQuery({
    queryKey: ['sp', spId, 'document-quote', scannable.map((r) => r.id)],
    queryFn: () => quoteScan(spId, scannable.map((r) => r.id)),
    enabled: open && scannable.length > 0,
  });
  const send = useMutation({
    mutationFn: (files: File[]) => uploadDocuments(spId, kind, files),
    onSuccess: (items) => { setRows(items); void qc.invalidateQueries({ queryKey: ['sp', spId] }); },
    onError: fail,
  });
  const scan = useMutation({
    mutationFn: (partial: boolean) => scanDocuments(spId, scannable.map((r) => r.id), partial),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['sp', spId] });
      void qc.invalidateQueries({ queryKey: ['firm', 'billing'] });
      toast.success(t('documents.scan.started', { credits: res.charged }));
      const only = res.items.length === 1 ? res.items[0] : undefined;
      if (reviewAfterScan && only) openDocument(only.id); else reset();
    },
    onError: (e) => { fail(e); void quote.refetch(); },
  });
  const manual = useMutation({
    mutationFn: () => markManual(spId, ready.map((r) => r.id)),
    onSuccess: (res) => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); const first = res.items[0]; if (first) openDocument(first.id); else reset(); },
    onError: fail,
  });

  const q = quote.data;
  const kindOptions = DOCUMENT_KINDS.map((k) => ({ value: k, label: t(`documents.kind.${k}` as MessageKey) }));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && reset()}>
      <DialogContent width="lg" title={t('documents.upload_title')} description={t('documents.upload_hint')}
        footer={ready.length > 0 ? (
          <>
            <Button variant="ghost" className="max-sm:hidden" onClick={reset}>{t('documents.scan.cancel')}</Button>
            <Button variant="secondary" disabled={manual.isPending} onClick={() => manual.mutate()}>{t('documents.scan.manual')}</Button>
            {q && !q.sufficient && q.affordable_count > 0 ? (
              <Button variant="secondary" disabled={scan.isPending} onClick={() => scan.mutate(true)}>
                {t('documents.scan.partial', { count: q.affordable_count, cost: q.items.slice(0, q.affordable_count).reduce((s, i) => s + i.cost, 0) })}
              </Button>
            ) : null}
            {q?.sufficient ? <Button variant="primary" disabled={scan.isPending} onClick={() => scan.mutate(false)}>{t('documents.scan.submit', { cost: q.total_cost })}</Button> : null}
          </>
        ) : undefined}
      >
        <div className="space-y-4">
          {rows.length === 0 ? (
            <>
              {fixedKind ? null : (
                <div className="space-y-2">
                  <div className="text-[12px] font-medium text-fg-muted">{t('documents.kind_label')}</div>
                  <RadioGroup value={kind} onValueChange={(v) => setKind(v as DocumentKind)} className="flex flex-col gap-2 sm:flex-row sm:gap-6">
                    {kindOptions.map((o) => (
                      <label key={o.value} className="flex items-center gap-2 text-[13.5px]"><RadioItem value={o.value} />{o.label}</label>
                    ))}
                  </RadioGroup>
                </div>
              )}
              <FileDrop accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,.pdf,.jpg,.jpeg,.png,.webp,.heic" multiple={!single} disabled={send.isPending} onFiles={(f) => send.mutate(f.slice(0, single ? 1 : OCR_MAX_FILES))}>
                <FileUp className="size-6 text-fg-muted" />
                <span className="text-[14px] font-medium">{t(send.isPending ? 'documents.uploading' : 'documents.upload_drop')}</span>
                <span className="text-[12.5px] text-fg-muted">{t(single ? 'documents.upload_limits_single' : 'documents.upload_limits', { files: OCR_MAX_FILES, mb: OCR_MAX_FILE_MB, pages: OCR_MAX_PAGES })}</span>
              </FileDrop>
            </>
          ) : (
            <>
              <ul className="divide-y divide-line rounded-md border border-line">
                {rows.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0 truncate text-[13.5px]">{r.page_count ? t('documents.scan.file', { name: r.file_name, pages: r.page_count }) : r.file_name}</span>
                    <div className="flex flex-col items-end gap-0.5 text-right">
                      <StatusBadge tone={TONES[r.status as keyof typeof TONES] ?? 'neutral'}>{t(`documents.status.${r.status}` as MessageKey)}</StatusBadge>
                      {r.status === 'DUPLICATE' && r.duplicate_of ? (
                        <button type="button" className="text-[12px] text-accent underline" onClick={() => openDocument(r.duplicate_of!)}>
                          {t('documents.duplicate')} · {t('documents.duplicate_open')}
                        </button>
                      ) : null}
                      {r.status === 'FAILED' && r.failure_reason ? <span className="text-[12px] text-fg-muted">{t(`documents.failure.${r.failure_reason}` as MessageKey)}</span> : null}
                      {r.status === 'UPLOADED' && (r.page_count ?? 0) > OCR_MAX_PAGES ? <span className="text-[12px] text-fg-muted">{t('documents.too_long', { pages: OCR_MAX_PAGES })}</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
              {q ? (
                <div className="space-y-2 rounded-md border border-line bg-subtle p-3 text-[13.5px]">
                  <p className="font-medium">
                    {t('documents.scan.summary', { documents: q.items.length, pages: q.items.reduce((s, i) => s + i.pages, 0), cost: q.total_cost, balance: q.balance, remaining: q.remaining })}
                  </p>
                  {!q.sufficient ? (
                    <div className="space-y-2">
                      <p className="text-danger">{t('documents.scan.insufficient', { needed: q.total_cost, balance: q.balance })}</p>
                      <p className="text-[12.5px] text-fg-muted">{t('documents.scan.next_month')}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
