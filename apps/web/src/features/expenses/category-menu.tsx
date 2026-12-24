import type { ExpenseCategory } from '@sp/contracts';
import { useT } from '@sp/messages/react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, StatusBadge } from '@sp/ui';
import { pickerCategories, type CategoryView } from './categories';

/**
 * The category chip with its inline picker: one component for the Expenses list and the bank lines, so both offer the same
 * categories in the same order (business 14.3, 12.5.2).
 */
export function CategoryMenu({ value, categories, viewOf, canEdit, onPick, placeholder, allowNone = true }: {
  value: string | null;
  categories: readonly ExpenseCategory[] | undefined;
  viewOf: (id: string | null) => CategoryView;
  canEdit: boolean;
  onPick: (categoryId: string | null) => void;
  /** Shown instead of "Bez kategorije" while nothing has been decided yet. */
  placeholder?: string | undefined;
  allowNone?: boolean;
}) {
  const t = useT();
  const v = viewOf(value);
  const waiting = !value && placeholder;
  const chip = <StatusBadge tone={waiting ? 'warning' : v.tone} caret={canEdit}>{waiting ? placeholder : v.name}</StatusBadge>;
  if (!canEdit) return chip;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="inline-flex items-center" onClick={(e) => e.stopPropagation()} aria-label={waiting ? placeholder : t('expenses.change_category')}>{chip}</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent onClick={(e) => e.stopPropagation()}>
        {pickerCategories(categories).map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => onPick(c.id)}>{viewOf(c.id).name}</DropdownMenuItem>
        ))}
        {allowNone ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onPick(null)}>{t('expenses.uncategorized')}</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
