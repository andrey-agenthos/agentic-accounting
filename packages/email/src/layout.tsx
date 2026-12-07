/** @jsxRuntime automatic */
/** @jsxImportSource react */
import { Body, Container, Head, Html, Link, Preview, Section, Text } from '@react-email/components';
import { render } from '@react-email/render';
import type { ReactNode } from 'react';
import type { Block } from './blocks';

const URL_RE = /(https?:\/\/[^\s<>"]+)/g;
const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/** A line with its URLs turned into links; everything else is escaped text. */
function Line({ text }: { text: string }): ReactNode {
  return text.split(URL_RE).map((part, i) =>
    i % 2 === 1 ? <Link key={i} href={part} style={{ color: '#1d4ed8' }}>{part}</Link> : part,
  );
}

function Paragraph({ block }: { block: Block }) {
  return (
    <Text style={{ margin: '0 0 16px', fontSize: '15px', lineHeight: '22px', color: '#111827' }}>
      {block.lines.map((l, i) => (
        <span key={i}>{i > 0 ? <br /> : null}<Line text={l} /></span>
      ))}
    </Text>
  );
}

export function EmailDocument({ lang, subject, blocks }: { lang: string; subject: string; blocks: Block[] }) {
  return (
    <Html lang={lang}>
      <Head><title>{subject}</title></Head>
      <Preview>{blocks[0]?.lines[0] ?? subject}</Preview>
      <Body style={{ margin: 0, backgroundColor: '#f3f4f6', fontFamily: font }}>
        <Container style={{ maxWidth: '560px', margin: '0 auto', padding: '24px 16px' }}>
          <Section style={{ backgroundColor: '#ffffff', borderRadius: '8px', padding: '24px' }}>
            {blocks.map((b, i) => <Paragraph key={i} block={b} />)}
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
