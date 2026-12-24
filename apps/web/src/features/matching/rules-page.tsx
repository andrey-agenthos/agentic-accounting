import { ApiError } from '@sp/api-client';
import type { RuleRow } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Code, ConfirmDialog, DateText, ListView, Money, Sheet, SheetContent, StatusBadge, toast } from '@sp/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate } from '@tanstack/react-router';
import { Ban, Check, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { confirmRule, deleteRule, listRules, updateRule, useCategories } from '@/api';
import { toListState, toSearchPatch, type ListSearch } from '@/shared/list-search';
import { DetailRow, DetailSection } from '../shared/detail';
import { withColumnAfter } from '../statements/definition';
import { CategoryName } from '../statements/line-category';
import { useCategoryView } from '../expenses/categories';
import { useCan } from '../statements/use-role';
import { ruleList } from './definition';
import { errorText } from '@/shared/error-text';

const TONE = { TRUSTED: 'success', SUGGEST: 'warning', DISABLED: 'muted' } as const;

function RuleSheet({ spId, rule, onClose }: { spId: string; rule: RuleRow | undefined; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const can = useCan();
  const decider = can('review:decide');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const done = (key: MessageKey) => { void qc.invalidateQueries({ queryKey: ['sp', spId] }); toast.success(t(key)); };
  const fail = (e: unknown) => toast.error(errorText(t, e));
  const confirm = useMutation({ mutationFn: () => confirmRule(spId, rule!.id), onSuccess: () => { done('rules.confirmed'); onClose(); }, onError: fail });
  const setStatus = useMutation({
    mutationFn: (status: RuleRow['status']) => updateRule(spId, rule!.id, rule!.version, { status }),
    onSuccess: () => { done('rules.saved'); onClose(); }, onError: fail,
  });
  const remove = useMutation({ mutationFn: () => deleteRule(spId, rule!.id), onSuccess: () => { done('rules.deleted'); setConfirmDelete(false); onClose(); }, onError: fail });
  return (
    <>
      <Sheet open={!!rule} onOpenChange={(o) => !o && onClose()}>
        {rule ? (
          <SheetContent
            title={<Code>{rule.key}</Code>}
            description={t(`rules.key_type.${rule.key_type}` as MessageKey)}
            footer={
              decider ? (
                <>
                  <Button variant="secondary" disabled={remove.isPending} onClick={() => setConfirmDelete(true)}><Trash2 />{t('rules.delete')}</Button>
                  {rule.status === 'DISABLED' ? (
                    <Button className="flex-1" disabled={setStatus.isPending} onClick={() => setStatus.mutate('TRUSTED')}><RotateCcw />{t('rules.enable')}</Button>
                  ) : (
                    <Button variant="secondary" className="flex-1" disabled={setStatus.isPending} onClick={() => setStatus.mutate('DISABLED')}><Ban />{t('rules.disable')}</Button>
                  )}
                  {rule.status === 'SUGGEST' ? <Button className="flex-1" disabled={confirm.isPending} onClick={() => confirm.mutate()}><Check />{t('rules.confirm')}</Button> : null}
                </>
              ) : undefined
            }
          >
            <DetailSection>
              <p className="mb-1 text-[12.5px] text-fg-muted">{t(`rules.sentence.${rule.direction}`)}</p>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] font-semibold">{t(`line_class.${rule.outcome_class}` as MessageKey)}</span>
                <StatusBadge tone={TONE[rule.status]}>{t(`rules.status.${rule.status}` as MessageKey)}</StatusBadge>
              </div>
              {rule.taught_by_sp_user ? <p className="mt-1 text-[12.5px] text-fg-muted">{t('rules.taught_by_sp')}</p> : null}
              {rule.shared ? <p className="mt-1 text-[12.5px] text-fg-muted">{t('rules.shared')}</p> : null}
            </DetailSection>
            <DetailSection>
              <dl>
                {rule.outcome_class === 'EXPENSE'
                  ? <DetailRow label={t('expenses.col.category')}><CategoryName spId={spId} id={rule.category_id} /></DetailRow>
                  : <DetailRow label={t('rules.col.customer')}>{rule.customer_name ?? '—'}</DetailRow>}
                <DetailRow label={t('rules.col.hits')}>{t('rules.hits_detail', { hits: rule.hits, confirmations: rule.confirmations, reversals: rule.reversals })}</DetailRow>
                {rule.amount_min && rule.amount_max ? (
                  <DetailRow label={t('rules.amount_range')}><Money amount={rule.amount_min} currency="BAM" /> – <Money amount={rule.amount_max} currency="BAM" /></DetailRow>
                ) : null}
                {rule.last_hit_at ? <DetailRow label={t('rules.col.last_hit')}><DateText value={rule.last_hit_at} /></DetailRow> : null}
                <DetailRow label={t('rules.col.created_at')}><DateText value={rule.created_at} /></DetailRow>
              </dl>
            </DetailSection>
          </SheetContent>
        ) : null}
      </Sheet>
      {rule ? (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={t('rules.delete_title')}
          description={t('rules.delete_body', { key: rule.key })}
          confirmLabel={t('rules.delete')}
          cancelLabel={t('common.cancel')}
          destructive
          pending={remove.isPending}
          onConfirm={() => remove.mutate()}
        />
      ) : null}
    </>
  );
}

/** "Zapamćeni odgovori": what the app does by itself because someone answered it once (business 12.4.7). Opened from the settings; accountants only. */
export function RulesPage({ spId, search, onSearch }: { spId: string; search: ListSearch; onSearch: (patch: Partial<ListSearch>) => void }) {
  const t = useT();
  const allowed = useCan()('review:read');
  const opened = useQuery({
    queryKey: ['sp', spId, 'rule', search.item],
    queryFn: async () => (await listRules(spId, { first: 200 })).items.find((r) => r.id === search.item),
    enabled: allowed && !!search.item,
  });
  const { data: categories } = useCategories(spId);
  const viewOf = useCategoryView(categories);
  const categoryText = (r: RuleRow) => (r.outcome_class === 'EXPENSE' ? viewOf(r.category_id).name : '');
  const definition = {
    ...ruleList,
    columns: withColumnAfter(ruleList.columns, 'outcome_class', { key: 'category_id', header: 'expenses.col.category', type: 'custom', width: { default: 200, min: 120 }, render: (r) => <span className="truncate">{categoryText(r)}</span>, text: categoryText }),
  };
  if (!allowed) return <Navigate to="/sp/$spId/settings" params={{ spId }} replace />;
  return (
    <>
      <ListView
        definition={definition}
        state={toListState(search)}
        onStateChange={(p) => onSearch(toSearchPatch(p))}
        fetchPage={(input) => listRules(spId, input)}
        queryScope={['sp', spId]}
        breadcrumb={<Link to="/sp/$spId/settings" params={{ spId }} search={{ tab: 'automation' }}>{t('nav.sp_settings')}</Link>}
        notice={<p className="text-[13px] text-fg-muted">{t('rules.about')}</p>}
        onOpenRow={(r) => onSearch({ item: r.id })}
      />
      <RuleSheet spId={spId} rule={search.item ? opened.data : undefined} onClose={() => onSearch({ item: undefined })} />
    </>
  );
}
