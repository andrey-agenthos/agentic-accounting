import type { InvoiceTemplate } from '@sp/contracts';

/**
 * A miniature invoice that shows what a template looks like, drawn in the chosen colour.
 * Classic: plain title with a thin coloured rule. Modern: a solid coloured header band and a tinted table header.
 */
export function TemplateThumb({ template, color, logo }: { template: InvoiceTemplate; color: string; logo?: string }) {
  const grey = (y: number, w: number, x = 14, h = 3) => <rect x={x} y={y} width={w} height={h} rx={1.5} fill="currentColor" opacity={0.18} />;
  const modern = template === 'modern';
  return (
    <svg viewBox="0 0 120 160" role="img" aria-hidden className="block w-full rounded border border-line bg-white text-fg">
      {modern ? <rect x={0} y={0} width={120} height={30} fill={color} /> : null}
      {logo ? <image href={logo} x={14} y={modern ? 6 : 10} width={18} height={18} preserveAspectRatio="xMidYMid meet" /> : <rect x={14} y={modern ? 8 : 12} width={16} height={14} rx={2} fill={modern ? 'white' : color} opacity={modern ? 0.85 : 0.9} />}
      <rect x={72} y={modern ? 11 : 13} width={34} height={5} rx={2} fill={modern ? 'white' : color} />
      <rect x={82} y={modern ? 20 : 21} width={24} height={3} rx={1.5} fill={modern ? 'white' : 'currentColor'} opacity={modern ? 0.7 : 0.25} />
      {modern ? null : <rect x={14} y={32} width={92} height={1.2} fill={color} />}
      {grey(40, 40)}
      {grey(46, 30)}
      {grey(40, 34, 72)}
      {grey(46, 26, 72)}
      <rect x={14} y={62} width={92} height={8} fill={modern ? color : 'none'} opacity={modern ? 0.16 : 1} stroke={modern ? 'none' : color} strokeWidth={modern ? 0 : 0.8} />
      <rect x={17} y={64.5} width={26} height={3} rx={1.5} fill={modern ? color : 'currentColor'} opacity={modern ? 0.9 : 0.4} />
      <rect x={82} y={64.5} width={20} height={3} rx={1.5} fill={modern ? color : 'currentColor'} opacity={modern ? 0.9 : 0.4} />
      {[76, 86, 96].map((y) => (
        <g key={y}>
          {grey(y, 44, 17)}
          {grey(y, 16, 86)}
          <rect x={14} y={y + 6} width={92} height={0.6} fill="currentColor" opacity={0.12} />
        </g>
      ))}
      <rect x={70} y={112} width={36} height={0.8} fill={color} />
      <rect x={72} y={117} width={14} height={3.5} rx={1.5} fill="currentColor" opacity={0.4} />
      <rect x={90} y={116.5} width={16} height={5} rx={2} fill={color} />
      {grey(138, 60)}
      {grey(144, 40)}
    </svg>
  );
}
