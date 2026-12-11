import type { IncomeSummary } from '@sp/contracts';
import { addMoney, subMoney } from '@sp/domain';
import { useT } from '@sp/messages/react';
import { Money, StatStrip } from '@sp/ui';
import { KPR_V2_AMOUNTS } from './definition';

type Totals = Record<(typeof KPR_V2_AMOUNTS)[number]['key'], string>;
const ZERO: Totals = { products: '0.00', goods: '0.00', services: '0.00', other: '0.00', financial: '0.00', total_net: '0.00', pdv: '0.00' };

function sum(months: IncomeSummary['months']): Totals {
  const out = { ...ZERO };
  for (const m of months) for (const k of Object.keys(out) as (keyof Totals)[]) out[k] = addMoney(out[k], m[k]);
  return out;
}

/**
 * The carry rows of the official form (business 26.3): "Doneseno stanje" before the chosen month and "Ukupno za
 * prenos" through it, per column 5-11. With no month chosen, the whole year (brought forward is zero).
 */
export function CarryStrip({ summary, month }: { summary: IncomeSummary; month: number | undefined }) {
  const t = useT();
  const brought = month ? sum(summary.months.filter((m) => m.month < month)) : ZERO;
  const through = month ? sum(summary.months.filter((m) => m.month <= month)) : sum(summary.months);
  const rows = [
    { key: 'brought', label: t('kpr2.brought'), values: brought },
    { key: 'month', label: t('kpr2.this_period'), values: Object.fromEntries(Object.keys(ZERO).map((k) => [k, subMoney(through[k as keyof Totals], brought[k as keyof Totals])])) as Totals },
    { key: 'carried', label: t('kpr2.carried'), values: through },
  ];
  return (
    <StatStrip
      footer={(
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[12.5px]">
            <thead>
              <tr className="border-b border-line text-left text-fg-muted">
                <th className="px-4 py-2 font-medium" />
                {KPR_V2_AMOUNTS.map((a) => <th key={a.key} className="px-3 py-2 text-right font-medium">{t(a.header)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={r.key === 'carried' ? 'font-semibold' : 'border-b border-line'}>
                  <th scope="row" className="whitespace-nowrap px-4 py-2 text-left font-medium">{r.label}</th>
                  {KPR_V2_AMOUNTS.map((a) => <td key={a.key} className="px-3 py-2 text-right font-figures"><Money amount={r.values[a.key]} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    />
  );
}
