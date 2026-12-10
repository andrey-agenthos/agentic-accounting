/** @jsxRuntime automatic */
/** @jsxImportSource react */
import { Body, Container, Head, Html, Link, Preview, Section, Text } from '@react-email/components';
import { render } from '@react-email/render';
import type { ReactNode } from 'react';
import { firstLine, isTable, type Block, type TableBlock } from './blocks';

const URL_RE = /(https?:\/\/[^\s<>"]+)/g;
const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/** A line with its URLs turned into links; everything else is escaped text. */
function Line({ text }: { text: string }): ReactNode {
  return text.split(URL_RE).map((part, i) =>
    i % 2 === 1 ? <Link key={i} href={part} style={{ color: '#1d4ed8' }}>{part}</Link> : part,
  );
}

function Paragraph({ block }: { block: Extract<Block, { lines: string[] }> }) {
  return (
    <Text style={{ margin: '0 0 16px', fontSize: '15px', lineHeight: '22px', color: '#111827' }}>
      {block.lines.map((l, i) => (
        <span key={i}>{i > 0 ? <br /> : null}<Line text={l} /></span>
      ))}
    </Text>
  );
}

const cell = { padding: '8px 10px', fontSize: '14px', lineHeight: '20px', color: '#111827', borderBottom: '1px solid #e5e7eb' } as const;

/** A table of figures; numbers right-aligned with tabular digits so the columns line up. */
function Table({ t }: { t: TableBlock['table'] }) {
  const align = (c: number) => (t.align[c] === 'right' ? 'right' : 'left') as 'left' | 'right';
  const num = (c: number) => (t.align[c] === 'right' ? { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' as const } : {});
  return (
    <table role="presentation" cellPadding={0} cellSpacing={0} width="100%" style={{ borderCollapse: 'collapse', margin: '0 0 16px', border: '1px solid #e5e7eb' }}>
      <thead>
        <tr style={{ backgroundColor: '#f9fafb' }}>
          {t.head.map((h, c) => <th key={c} align={align(c)} style={{ ...cell, fontSize: '12px', fontWeight: 600, color: '#6b7280', textAlign: align(c) }}>{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {t.rows.map((r, i) => (
          <tr key={i}>{r.map((v, c) => <td key={c} align={align(c)} style={{ ...cell, ...num(c), textAlign: align(c) }}>{v}</td>)}</tr>
        ))}
      </tbody>
      {t.foot ? (
        <tfoot>
          <tr style={{ backgroundColor: '#f9fafb' }}>
            {t.foot.map((v, c) => <td key={c} align={align(c)} style={{ ...cell, ...num(c), fontWeight: 700, borderBottom: 'none', textAlign: align(c) }}>{v}</td>)}
          </tr>
        </tfoot>
      ) : null}
    </table>
  );
}

export function EmailDocument({ lang, subject, blocks }: { lang: string; subject: string; blocks: Block[] }) {
  return (
    <Html lang={lang}>
      <Head><title>{subject}</title></Head>
      <Preview>{firstLine(blocks) ?? subject}</Preview>
      <Body style={{ margin: 0, backgroundColor: '#f3f4f6', fontFamily: font }}>
        <Container style={{ maxWidth: '560px', margin: '0 auto', padding: '24px 16px' }}>
          <Section style={{ backgroundColor: '#ffffff', borderRadius: '8px', padding: '24px' }}>
            {blocks.map((b, i) => (isTable(b) ? <Table key={i} t={b.table} /> : <Paragraph key={i} block={b} />))}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

/** The HTML part of an email. */
export function renderHtml(c: { subject: string; blocks: Block[] }, lang: string): Promise<string> {
  return render(<EmailDocument lang={lang} subject={c.subject} blocks={c.blocks} />);
}
