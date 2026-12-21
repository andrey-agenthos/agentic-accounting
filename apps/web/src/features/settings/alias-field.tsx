import { EmailAliasSchema } from '@sp/contracts';
import type { MessageKey } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { Button, Field, Input } from '@sp/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ComponentProps } from 'react';
import { checkEmailAlias } from '@/api';

/** Suggestions a refused save sent back (`params.suggestions`), for the field to offer. */
export const suggestionsOf = (e: unknown): string[] => {
  const s = (e as { params?: { suggestions?: unknown } }).params?.suggestions;
  return Array.isArray(s) ? s.filter((x): x is string => typeof x === 'string') : [];
};

/** The value after it has stopped changing for `ms`: one check per pause, not per keystroke. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/**
 * The firm address name with a live check (business 25.2): while the owner types, the server says whether the name is free
 * here and at VorxOS, and offers free names to click when it is reserved or taken. Saving checks again; a refusal's
 * suggestions come in through `saveSuggestions`.
 */
export function AliasField({
  label, value, current, domain, error, saveSuggestions = [], onPick, inputProps,
}: {
  label: string;
  value: string;
  /** The firm's alias now: it needs no check. */
  current: string;
  domain: string;
  /** The form's own error (format, or a refused save), as a message key or text. */
  error: string | undefined;
  saveSuggestions?: string[];
  onPick: (alias: string) => void;
  inputProps: ComponentProps<typeof Input>;
}) {
  const t = useT();
  const typed = value.trim().toLowerCase();
  const candidate = useDebounced(typed, 400);
  const checkable = candidate !== current && EmailAliasSchema.safeParse(candidate).success;
  const check = useQuery({ queryKey: ['firm', 'email-alias-check', candidate], queryFn: () => checkEmailAlias(candidate), enabled: checkable, staleTime: 15_000 });
  const settled = checkable && candidate === typed && !check.isPending;
  const result = settled ? check.data : undefined;

  let hint: string = t('email_intake.alias_hint');
  if (checkable && !settled) hint = t('email_intake.alias_checking');
  else if (result?.available) hint = t('email_intake.alias_available');
  const problem = result && !result.available ? t(`email_intake.alias_problem.${result.reason ?? 'TAKEN'}` as MessageKey) : undefined;
  const suggestions = (result && !result.available ? result.suggestions : saveSuggestions).filter((s) => s !== typed);

  return (
    <div className="flex flex-col gap-2">
      <Field label={label} hint={hint} error={error ?? problem}>
        <div className="flex items-center gap-2">
          <Input autoComplete="off" autoCapitalize="none" spellCheck={false} className="min-w-0 flex-1" {...inputProps} />
          <span className="flex-none font-mono text-[13px] text-fg-muted">@{domain}</span>
        </div>
      </Field>
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="alias-suggestions">
          <span className="text-[12px] text-fg-muted">{t('email_intake.alias_suggestions')}</span>
          {suggestions.map((s) => (
            <Button key={s} type="button" size="sm" variant="soft" className="font-mono" onClick={() => onPick(s)}>{s}</Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
