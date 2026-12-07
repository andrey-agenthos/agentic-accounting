import { Figure, cn } from '@sp/ui';

/** Progress toward the 300.000 KM income limit; goes amber above 75 %, red above 90 %. */
export function LimitBar({ value }: { value: number }) {
  const tone = value >= 90 ? 'bg-st-danger' : value >= 75 ? 'bg-st-warning' : 'bg-accent';
  return (
    <div className="flex w-full items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-hover">
        <div className={cn('h-full rounded-full', tone)} style={{ width: `${Math.min(100, value)}%` }} />
      </div>
      <Figure className="w-9 text-right text-[12px] text-fg-muted">{value}%</Figure>
    </div>
  );
}
