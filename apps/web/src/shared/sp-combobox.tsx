import { useT } from '@sp/messages/react';
import { Combobox } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { listSwitcherSps } from '@/api';

const NONE = '__none';

/** Picks one of the firm's entrepreneurs, or none: searchable by name and owner, over the whole firm list. */
export function SpCombobox({ value, onChange, noneLabel }: { value: string | null | undefined; onChange: (spId: string | null) => void; noneLabel: string }) {
  const t = useT();
  // Same key and data as the menu's entrepreneur switcher for a firm member.
  const sps = useQuery({ queryKey: ['firm', 'sps', 'switcher', null], queryFn: () => listSwitcherSps(null), staleTime: 60_000 });
  return (
    <Combobox
      value={value ?? NONE}
      onChange={(v) => onChange(v === NONE ? null : v)}
      options={[{ value: NONE, label: noneLabel }, ...(sps.data ?? []).map((s) => ({ value: s.id, label: s.name, hint: s.owner_name }))]}
      placeholder={noneLabel}
      searchPlaceholder={t('shell.search_sp')}
      emptyText={t('shell.no_sp')}
    />
  );
}
