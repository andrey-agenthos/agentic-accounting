import { useId } from 'react';
import { useT } from '@sp/messages/react';
import { CUT, DOT } from '@/app/logo';

const CARD = '#1d1f26';
const LINE = '#2c2e37';
const BAR = '#3a3c46';
const FAINT = '#7d808a';
const INK = '#14151a';

const IN_PATHS = [
  'M168 62 C 230 62, 240 125, 300 125',
  'M168 130 L 300 127',
  'M168 200 C 230 200, 240 129, 300 129',
];
const OUT_PATHS = [
  'M420 125 C 480 125, 480 52, 548 52',
  'M420 127 L 548 127',
  'M420 129 C 480 129, 480 202, 548 202',
];

/** Dashed connectors with an amber pulse travelling along each one; `delay` offsets the group so "out" follows "in". */
function Wires({ paths, delay }: { paths: string[]; delay: number }) {
  return (
    <g strokeWidth="1.4" strokeLinecap="round">
      {paths.map((d) => (
        <path key={d} d={d} stroke={BAR} strokeDasharray="3 5" />
      ))}
      {paths.map((d, i) => (
        <path
          key={d}
          d={d}
          pathLength={100}
          stroke={DOT}
          strokeWidth="2"
          strokeDasharray="12 88"
          className="animate-flow motion-reduce:hidden"
          style={{ animationDelay: `${delay + i * 0.35}s` }}
        />
      ))}
    </g>
  );
}

function Output({ y, title, note }: { y: number; title: string; note: string }) {
  return (
    <g transform={`translate(548 ${y})`}>
      <rect width="158" height="48" rx="10" fill={CARD} stroke={LINE} />
      <circle cx="24" cy="24" r="11" fill={DOT} />
      <path
        d="m18.5 24.5 4 4 7-8"
        stroke={INK}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x="44" y="21" fontSize="11" fill="#e6e7ea">
        {title}
      </text>
      <text x="44" y="35" fontSize="8.5" fill={FAINT}>
        {note}
      </text>
    </g>
  );
}

/**
 * The picture from the proposal cover: documents come in on the left, tabula does the work in the middle, and the
 * kept books, the tax forms and the client email come out on the right. Drawn for the dark marketing panel.
 */
export function WorkerFlow({ className }: { className?: string }) {
  const t = useT();
  const id = useId();
  const label = { fontSize: 8, fill: FAINT, letterSpacing: 1, className: 'uppercase' };
  return (
    <svg viewBox="0 0 720 250" fill="none" className={className}>
      <defs>
        <radialGradient id={`${id}glow`}>
          <stop offset="0" stopColor={DOT} stopOpacity="0.32" />
          <stop offset="1" stopColor={DOT} stopOpacity="0" />
        </radialGradient>
        <mask id={`${id}cut`} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
          <rect width="64" height="64" fill="white" />
          <path d={CUT} stroke="black" strokeWidth="7" fill="none" />
        </mask>
      </defs>

      {/* incoming documents */}
      <g transform="translate(18 20) rotate(-5 60 40)">
        <rect width="128" height="76" rx="9" fill={CARD} stroke={LINE} />
        <rect x="14" y="14" width="42" height="6" rx="3" fill={DOT} />
        <rect x="14" y="30" width="100" height="4" rx="2" fill={BAR} />
        <rect x="14" y="41" width="84" height="4" rx="2" fill={BAR} />
        <rect x="14" y="52" width="92" height="4" rx="2" fill={BAR} />
        <text x="14" y="69" {...label}>
          {t('login.hero_in_receipt')}
        </text>
      </g>
      <g transform="translate(32 92)">
        <rect width="128" height="76" rx="9" fill={CARD} stroke={LINE} />
        <rect x="14" y="14" width="30" height="6" rx="3" fill="#8393ff" />
        <g fill={BAR}>
          <rect x="14" y="30" width="62" height="4" rx="2" />
          <rect x="88" y="30" width="26" height="4" rx="2" />
          <rect x="14" y="41" width="50" height="4" rx="2" />
          <rect x="88" y="41" width="26" height="4" rx="2" />
          <rect x="14" y="52" width="70" height="4" rx="2" />
          <rect x="88" y="52" width="26" height="4" rx="2" />
        </g>
        <text x="14" y="69" {...label}>
          {t('login.hero_in_statement')}
        </text>
      </g>
      <g transform="translate(14 166) rotate(4 60 40)">
        <rect width="128" height="70" rx="9" fill={CARD} stroke={LINE} />
        <rect x="14" y="14" width="36" height="6" rx="3" fill="#5fd3a0" />
        <rect x="14" y="30" width="96" height="4" rx="2" fill={BAR} />
        <rect x="14" y="41" width="72" height="4" rx="2" fill={BAR} />
        <text x="14" y="60" {...label}>
          {t('login.hero_in_invoice')}
        </text>
      </g>

      <Wires paths={IN_PATHS} delay={0} />

      {/* the worker */}
      <circle cx="360" cy="127" r="118" fill={`url(#${id}glow)`} />
      <circle cx="360" cy="127" r="74" stroke={LINE} />
      <circle cx="360" cy="127" r="57" fill={CARD} stroke={LINE} />
      <g transform="translate(334 92) scale(0.8125)">
        <rect width="64" height="64" fill="white" mask={`url(#${id}cut)`} />
        <circle cx="47" cy="37" r="6.5" fill={DOT} />
      </g>
      <rect x="323" y="157" width="74" height="18" rx="9" fill={DOT} />
      <text
        x="360"
        y="169.3"
        textAnchor="middle"
        fontSize="9"
        fontWeight="700"
        letterSpacing="1.2"
        fill={INK}
        className="uppercase"
      >
        {t('login.hero_worker')}
      </text>

      <Wires paths={OUT_PATHS} delay={1.3} />

      <Output y={28} title={t('login.hero_out_books')} note={t('login.hero_out_books_note')} />
      <Output y={103} title={t('login.hero_out_forms')} note={t('login.hero_out_forms_note')} />
      <Output y={178} title={t('login.hero_out_email')} note={t('login.hero_out_email_note')} />
    </svg>
  );
}
