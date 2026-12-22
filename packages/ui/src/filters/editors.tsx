import type { FilterChip, Scalar } from '@sp/contracts';
import { formatDate, formatDecimal, isoDate, parseMoneyInput } from '@sp/domain';
import type { TFunction } from '@sp/messages';
import { useT } from '@sp/messages/react';
import { useState } from 'react';
import type { FilterFieldDef } from '../grid/definition';
import { Button } from '../primitives/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList, type ComboOption } from '../primitives/command';
import { Checkbox, Input, RadioGroup, RadioItem, Select } from '../primitives/form';
import { DatePicker } from '../primitives/date-picker';

export type EntityOptions = Readonly<Record<string, readonly ComboOption[]>>;

const asArray = (v: Scalar | Scalar[] | undefined): Scalar[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

export function optionLabel(field: FilterFieldDef, value: string, t: TFunction, entities: EntityOptions): string {
  if (field.editor === 'entity') return entities[field.key]?.find((o) => o.value === value)?.label ?? value;
  const o = field.options?.find((x) => x.value === value);
  return o ? t(o.label) : value;
}

const CHIP_LIST_MAX = 2;

/** "Status is Izdata, Poslata" */
export function chipText(chip: FilterChip, field: FilterFieldDef, t: TFunction, entities: EntityOptions): { label: string; value: string; count?: number } {
  const label = t(field.label);
  const values = asArray(chip.value);
  switch (field.editor) {
    case 'multi_select':
    case 'entity':
      // More than two picks collapse into a count; clicking the chip reopens the picker to change them.
      if (values.length > CHIP_LIST_MAX) return { label, value: t('filter.n_selected', { count: values.length }), count: values.length };
      return { label, value: values.map((v) => optionLabel(field, String(v), t, entities)).join(', ') };
    case 'boolean':
      return { label, value: chip.value === true ? t('filter.yes') : t('filter.no') };
    case 'date_range': {
      const from = formatDate(String(values[0]));
      const to = formatDate(String(values[1]));
      // Same year: show it once ("01.12. – 31.12.2026").
      const short = from.slice(-4) === to.slice(-4) ? from.slice(0, 6) : from;
      return { label, value: `${short} – ${to}` };
    }
    case 'number_range': {
      const [a, b] = values;
      const fmt = (v: Scalar | undefined) => (v === undefined || v === '' || v === null ? '…' : formatDecimal(String(v), 2));
      return { label, value: `${fmt(a)} – ${fmt(b)}` };
    }
    default:
      // A link from another screen may name several exact values (`in`).
      if (chip.op === 'in') return { label, value: values.length > CHIP_LIST_MAX ? t('filter.n_selected', { count: values.length }) : values.join(', ') };
      return { label, value: `${t(chip.op === 'eq' ? 'filter.op_eq' : 'filter.op_contains')} “${String(values[0] ?? '')}”` };
  }
}

type EditorProps = {
  field: FilterFieldDef;
  initial: FilterChip | undefined;
  entities: EntityOptions;
  onApply: (chip: FilterChip) => void;
};

function Apply({ disabled, onClick }: { disabled?: boolean; onClick: () => void }) {
  const t = useT();
  return (
    <Button variant="primary" className="w-full" disabled={disabled} onClick={onClick}>
      {t('filter.apply')}
    </Button>
  );
}

function MultiSelectEditor({ field, initial, entities, onApply }: EditorProps) {
  const t = useT();
  const [picked, setPicked] = useState<string[]>(asArray(initial?.value).map(String));
  const options: { value: string; label: string }[] =
    field.editor === 'entity'
      ? [...(entities[field.key] ?? [])]
      : (field.options ?? []).map((o) => ({ value: o.value, label: t(o.label) }));
  const toggle = (v: string) => setPicked((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]));
  return (
    <div className="flex flex-col gap-2">
      <Command className="rounded-md border border-line">
        {options.length > 6 ? <CommandInput placeholder={t('filter.search_values')} /> : null}
        <CommandList className="max-h-56">
          <CommandEmpty>{t('filter.no_values')}</CommandEmpty>
          {options.map((o) => (
            <CommandItem key={o.value} value={o.label} onSelect={() => toggle(o.value)}>
              <Checkbox checked={picked.includes(o.value)} tabIndex={-1} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
            </CommandItem>
          ))}
        </CommandList>
      </Command>
      <Apply disabled={picked.length === 0} onClick={() => onApply({ field: field.key, op: 'in', value: picked })} />
    </div>
  );
}

function TextEditor({ field, initial, onApply }: EditorProps) {
  const t = useT();
  const [op, setOp] = useState<'contains' | 'eq'>(initial?.op === 'eq' ? 'eq' : 'contains');
  const [text, setText] = useState(String(asArray(initial?.value)[0] ?? ''));
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onApply({ field: field.key, op, value: text.trim() });
      }}
    >
      <Select
        value={op}
        onValueChange={(v) => setOp(v as 'contains' | 'eq')}
        options={[
          { value: 'contains', label: t('filter.op_contains') },
          { value: 'eq', label: t('filter.op_eq') },
        ]}
      />
      <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t('filter.text_placeholder')} />
      <Apply disabled={!text.trim()} onClick={() => text.trim() && onApply({ field: field.key, op, value: text.trim() })} />
    </form>
  );
}

function NumberRangeEditor({ field, initial, onApply }: EditorProps) {
  const t = useT();
  const v = asArray(initial?.value);
  const [min, setMin] = useState(v[0] ? formatDecimal(String(v[0]), 2) : '');
  const [max, setMax] = useState(v[1] ? formatDecimal(String(v[1]), 2) : '');
  const a = parseMoneyInput(min);
  const b = parseMoneyInput(max);
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        <Input inputMode="decimal" className="font-figures" value={min} onChange={(e) => setMin(e.target.value)} placeholder={t('filter.min')} />
        <Input inputMode="decimal" className="font-figures" value={max} onChange={(e) => setMax(e.target.value)} placeholder={t('filter.max')} />
      </div>
      <Apply disabled={a === undefined && b === undefined} onClick={() => onApply({ field: field.key, op: 'between', value: [a ?? '', b ?? ''] })} />
    </div>
  );
}

function presetRange(id: string): [string, string] {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (id) {
    case 'this_month': return [isoDate(new Date(y, m, 1)), isoDate(new Date(y, m + 1, 0))];
    case 'last_month': return [isoDate(new Date(y, m - 1, 1)), isoDate(new Date(y, m, 0))];
    case 'last_30': return [isoDate(new Date(y, m, now.getDate() - 30)), isoDate(now)];
    default: return [isoDate(new Date(y, 0, 1)), isoDate(new Date(y, 11, 31))];
  }
}

function DateRangeEditor({ field, initial, onApply }: EditorProps) {
  const t = useT();
  const v = asArray(initial?.value);
  const [from, setFrom] = useState<string | undefined>(v[0] ? String(v[0]) : undefined);
  const [to, setTo] = useState<string | undefined>(v[1] ? String(v[1]) : undefined);
  const presets = ['this_month', 'last_month', 'last_30', 'this_year'] as const;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {presets.map((p) => (
          <Button key={p} size="sm" variant="secondary" onClick={() => onApply({ field: field.key, op: 'between', value: presetRange(p) })}>
            {t(`filter.preset_${p}` as 'filter.preset_this_month')}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <DatePicker value={from} onChange={setFrom} placeholder={t('filter.from')} />
        <DatePicker value={to} onChange={setTo} placeholder={t('filter.to')} />
      </div>
      <Apply disabled={!from || !to} onClick={() => from && to && onApply({ field: field.key, op: 'between', value: [from, to] })} />
    </div>
  );
}

function BooleanEditor({ field, initial, onApply }: EditorProps) {
  const t = useT();
  const [val, setVal] = useState(initial?.value === false ? 'no' : 'yes');
  return (
    <div className="flex flex-col gap-3">
      <RadioGroup value={val} onValueChange={setVal} className="flex flex-col gap-2">
        {(['yes', 'no'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-[13px]">
            <RadioItem value={k} />
            {t(k === 'yes' ? 'filter.yes' : 'filter.no')}
          </label>
        ))}
      </RadioGroup>
      <Apply onClick={() => onApply({ field: field.key, op: 'eq', value: val === 'yes' })} />
    </div>
  );
}

export function FilterEditor(props: EditorProps) {
  switch (props.field.editor) {
    case 'multi_select':
    case 'entity': return <MultiSelectEditor {...props} />;
    case 'number_range': return <NumberRangeEditor {...props} />;
    case 'date_range': return <DateRangeEditor {...props} />;
    case 'boolean': return <BooleanEditor {...props} />;
    default: return <TextEditor {...props} />;
  }
}
