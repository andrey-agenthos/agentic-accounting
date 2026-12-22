import type { TransactionDetail } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { toast } from '@sp/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { decideTransaction, fetchObligations, fetchOverviewRow, fetchTransaction, listFirmTransactions } from '@/api';
import { previousMonth } from '@/shared/dates';
import type { TaskKind } from '@/shared/firm-search';
import { DocumentSheet } from '../documents/document-sheet';
import { UploadDialog as DocumentUploadDialog } from '../documents/upload-dialog';
import { ExpenseDialog } from '../expenses/expense-dialog';
import { ExpenseSheet } from '../expenses/expense-sheet';
import { PreviewSheet } from '../monthly-obligations/preview-sheet';
import { BLOCKING_CHIP } from '../firm-transactions/definition';
import { InvoiceDetailSheet } from '../invoices/detail-sheet';
import { InvoiceDialog } from '../invoices/invoice-dialog';
import { ReviewSheet } from '../matching/review-sheet';
import { SpWizard } from '../sps/wizard';
import { UploadDialog as StatementUploadDialog } from '../statements/upload-dialog';
import { useCan } from '../statements/use-role';
import { LineAlternatives, LineNotice } from './line-context';
import { ObligationPayDialog } from './obligation-pay-dialog';
import { ObligationWaiveDialog } from './obligation-waive-dialog';
import { SpPanel } from './sp-panel';
import { useFirmLayer } from './use-firm-layer';

/** Tasks that are a sheet replace the panel in the same drawer; the rest are dialogs over it (tech spec 11.15, Layers). */
const SHEET_TASKS: readonly TaskKind[] = ['invoice', 'expense', 'document', 'line', 'lines', 'send'];

/** The line a new invoice or expense is made from (`?line=`): its data prefills the dialog. */
function useSeedLine(spId: string | undefined, lineId: string | undefined) {
  return useQuery({ queryKey: ['sp', spId, 'transaction', lineId], queryFn: () => fetchTransaction(spId!, lineId!), enabled: !!spId && !!lineId });
}

const commaAmount = (v: string) => v.replace('.', ',');

/**
 * One host for every in-place task on a firm page (tech spec 11.15). It reads `?sp=` and `?task=` and renders the existing
 * feature components; it never navigates into an SP workspace and never writes the sidebar's current SP.
 */
export function SpTaskHost() {
  const t = useT();
  const L = useFirmLayer();
  const can = useCan();
  const qc = useQueryClient();
  const spId = L.sp;
  const task = L.task;
  const month = L.month ?? previousMonth();
  const isSheet = !!task && SHEET_TASKS.includes(task.kind);
  const row = useQuery({ queryKey: ['firm', 'overview', month, 'row', spId], queryFn: () => fetchOverviewRow(spId!, month), enabled: !!spId });
  const seed = useSeedLine(spId, task?.kind === 'invoice.new' || task?.kind === 'expense.new' ? L.line : undefined);
  const wantsSeed = !!L.line && (task?.kind === 'invoice.new' || task?.kind === 'expense.new');
  const seedReady = !wantsSeed || !!seed.data;
  // `lines` steps through the entrepreneur's open lines: the first one that still blocks the send.
  const open = useQuery({
    queryKey: ['firm', 'transactions', 'open-of', spId],
    queryFn: () => listFirmTransactions({ first: 1, filter: { and: [{ sp_id: { in: [spId!] } }, { [BLOCKING_CHIP.field]: { [BLOCKING_CHIP.op]: BLOCKING_CHIP.value } }] }, sort: [{ field: 'posted_at', direction: 'asc' }] }),
    enabled: task?.kind === 'lines' && !!spId,
  });
  const payable = useQuery({ queryKey: ['sp', spId, 'obligations', 'all'], queryFn: () => fetchObligations(spId!), enabled: (task?.kind === 'obligation.pay' || task?.kind === 'obligation.waive') && !!spId });
  const payObligation = task?.kind === 'obligation.pay' ? payable.data?.find((o) => o.id === task.id) : undefined;
  const waiveTarget = task?.kind === 'obligation.waive' && can('obligations:manage') ? payable.data?.find((o) => o.id === task.id) : undefined;
  if (!spId) return null;
  const openTask = (kind: TaskKind, id?: string, line?: string, step?: number) => L.openTask(spId, kind, id, line, step);
  const lineId = task?.kind === 'line' ? task.id : task?.kind === 'lines' ? open.data?.items[0]?.id : undefined;
  const name = row.data?.name;

  /** An invoice made from a payment: once saved (and issued) the line is decided against it, so nothing is picked by hand (business 12.5.5). */
  const linkLineToInvoice = async (inv: { id: string; status: string; amount: string; customer_id?: string }) => {
    const line = seed.data;
    if (!line || inv.status === 'DRAFT') return;
    const fresh = await fetchTransaction(spId, line.id);
    await decideTransaction(spId, line.id, {
      expected_version: fresh.version, action: 'CHOOSE', class: 'CUSTOMER_PAYMENT',
      ...(inv.customer_id ? { customer_id: inv.customer_id } : {}), invoice_id: inv.id,
      allocations: [{ invoice_id: inv.id, amount: Number(line.amount) > Number(inv.amount) ? inv.amount : line.amount }],
    });
    void qc.invalidateQueries({ queryKey: ['firm'] });
  };
  /** An uploaded invoice is linked to its bank line by the server when it is confirmed; the user returns to the line and sees it settled. */
  const afterDocument = async (fromLine: string) => {
    L.openTask(spId, 'line', fromLine);
    const line = await qc.fetchQuery({ queryKey: ['sp', spId, 'line', fromLine], queryFn: () => fetchTransaction(spId, fromLine), staleTime: 0 });
    if (['AUTO', 'CONFIRMED', 'MANUAL'].includes(line.resolution)) toast.success(t('documents.review.line_linked'));
    else toast.error(t('documents.review.line_not_linked'));
  };
  const seedLine = seed.data as TransactionDetail | undefined;

  return (
    <>
      <SpPanel focus={L.focus}
        spId={isSheet ? undefined : spId}
        month={month}
        onOpenTask={(kind, id) => openTask(kind, id)}
        onClose={L.close}
      />
      {task?.kind === 'invoice' ? <InvoiceDetailSheet spId={spId} id={task.id} onClose={L.close} onBack={L.back} onEdit={(id) => openTask('invoice.edit', id)} onOpen={(id) => openTask('invoice', id)} /> : null}
      {task?.kind === 'expense' ? <ExpenseSheet spId={spId} id={task.id} onClose={L.close} onBack={L.back} onEdit={(id) => openTask('expense.edit', id)} /> : null}
      {task?.kind === 'send' ? <PreviewSheet id={spId} month={month} onClose={L.close} onBack={L.back} onEdit={(step) => openTask('sp.edit', undefined, undefined, step)} onTask={(kind) => openTask(kind)} /> : null}
      {lineId ? (
        <ReviewSheet
          spId={spId}
          id={lineId}
          onClose={L.close}
          onBack={L.back}
          onNext={task?.kind === 'lines' ? () => void open.refetch() : undefined}
          spName={name}
          notice={(line) => <LineNotice line={line} />}
          alternatives={(line) => (
            <LineAlternatives
              spId={spId} line={line} canAsk={can('review:decide')}
              onCreateInvoice={() => openTask('invoice.new', undefined, line.id)}
              onUploadInvoice={() => openTask('document.upload', undefined, line.id)}
              onCreateExpense={() => openTask('expense.new', undefined, line.id)}
            />
          )}
        />
      ) : null}
      {task?.kind === 'invoice.new' || task?.kind === 'invoice.edit' ? (
        <InvoiceDialog
          key={`${task.kind}:${task.id ?? ''}:${L.line ?? ''}`}
          spId={spId}
          open={seedReady}
          id={task.kind === 'invoice.edit' ? task.id : undefined}
          onClose={() => (L.line ? L.openTask(spId, 'line', L.line) : L.back())}
          prefill={seedLine ? { lines: [{ description: seedLine.description || seedLine.counterparty, qty: '1', unit: '', unit_price: commaAmount(seedLine.amount) }], currency: seedLine.currency, issued_at: seedLine.posted_at } : undefined}
          onSaved={seedLine ? (inv) => linkLineToInvoice(inv as never) : undefined}
        />
      ) : null}
      {task?.kind === 'expense.new' || task?.kind === 'expense.edit' ? (
        <ExpenseDialog
          key={`expense:${task.id ?? ''}:${L.line ?? ''}`}
          spId={spId}
          open={seedReady}
          id={task.kind === 'expense.edit' ? task.id : undefined}
          onClose={() => (L.line ? L.openTask(spId, 'line', L.line) : L.back())}
          prefill={seedLine ? { title: seedLine.counterparty, date: seedLine.posted_at, amount: commaAmount(seedLine.amount), currency: seedLine.currency, link: seedLine.id } : undefined}
        />
      ) : null}
      {task?.kind === 'statement.upload' ? <StatementUploadDialog spId={spId} open onClose={L.back} /> : null}
      {task?.kind === 'document.upload' ? (
        <DocumentUploadDialog
          spId={spId} open reviewAfterScan
          onClose={() => (L.line ? L.openTask(spId, 'line', L.line) : L.back())}
          onOpenDocument={(id) => openTask('document', id, L.line)}
          {...(L.line ? { initialKind: 'ISSUED_INVOICE' as const, fixedKind: true, single: true } : {})}
        />
      ) : null}
      {task?.kind === 'document' ? (
        <DocumentSheet
          spId={spId} id={task.id} lineId={L.line}
          onClose={L.close}
          onBack={() => (L.line ? L.openTask(spId, 'line', L.line) : L.back())}
          onConfirmed={L.line ? () => void afterDocument(L.line!) : undefined}
          onOpenInvoice={(id) => openTask('invoice', id)}
        />
      ) : null}
      {waiveTarget ? <ObligationWaiveDialog spId={spId} obligation={waiveTarget} onClose={L.back} /> : null}
      {payObligation ? <ObligationPayDialog spId={spId} obligation={payObligation} onClose={L.back} /> : null}
      {task?.kind === 'sp.edit' ? <SpWizard open id={spId} step={L.step ?? 1} onStep={(step) => L.setStep(step)} onClose={L.back} onSaved={() => void qc.invalidateQueries({ queryKey: ['firm'] })} /> : null}
    </>
  );
}
