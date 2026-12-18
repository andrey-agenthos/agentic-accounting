/** @jsxRuntime automatic */
/** @jsxImportSource react */
import { Body, Button, Container, Head, Html, Img, Link, Preview, Section, Text } from '@react-email/components';
import { render } from '@react-email/render';
import { translate, type Locale, type MessageKey } from '@sp/messages';
import type { ReactNode } from 'react';
import { firstLine, isAction, isTable, type ActionBlock, type MailBlock, type ParagraphBlock, type TableBlock } from './blocks';
import { color, font, LOGO_SIZE, logoUrl, type HeaderLogo } from './brand';

const URL_RE = /(https?:\/\/[^\s<>"]+)/g;
const tr = (locale: Locale, key: string, params?: Record<string, string | number>) => translate(locale, key as MessageKey, params);
const toLocale = (lang: string): Locale => (lang === 'en' || lang === 'sr' ? lang : 'ba') as Locale;
const htmlLang = (l: Locale) => (l === 'en' ? 'en' : l === 'sr' ? 'sr-Latn' : 'bs');

/**
 * `platform`: Tabula's own mail (sign-up, invitations, obligations, notifications): logo header and Tabula footer.
 * `plain`: mail an SP sends to its customers through the app (invoices): the same typography, no Tabula branding.
 */
export type EmailVariant = 'platform' | 'plain';

/** A line with its URLs turned into links; everything else is escaped text. */
function Line({ text, muted }: { text: string; muted?: boolean | undefined }): ReactNode {
  return text.split(URL_RE).map((part, i) =>
    i % 2 === 1 ? <Link key={i} href={part} style={{ color: muted ? color.fgMuted : color.accent, textDecoration: 'underline', overflowWrap: 'anywhere' }}>{part}</Link> : part,
  );
}

function Paragraph({ block }: { block: ParagraphBlock }) {
  const style = block.muted
    ? { margin: '0 0 16px', fontSize: '13px', lineHeight: '20px', color: color.fgMuted }
    : { margin: '0 0 16px', fontSize: '15px', lineHeight: '24px', color: color.fg };
  return (
    <Text style={style}>
      {block.lines.map((l, i) => (
        <span key={i}>{i > 0 ? <br /> : null}<Line text={l} muted={block.muted} /></span>
      ))}
    </Text>
  );
}

/** A button in the logo's ink, then the raw link for clients that drop buttons or readers who copy it. */
function Action({ a, locale }: { a: ActionBlock['action']; locale: Locale }) {
  return (
    <Section style={{ margin: '4px 0 20px' }}>
      {a.lead.length ? <Paragraph block={{ lines: a.lead }} /> : null}
      <Button
        href={a.url}
        style={{
          backgroundColor: color.accent, color: color.accentFg, borderRadius: '8px', padding: '12px 22px',
          fontSize: '15px', lineHeight: '20px', fontWeight: 600, textDecoration: 'none', display: 'inline-block',
        }}
      >
        {a.label}
      </Button>
      <Text style={{ margin: '14px 0 0', fontSize: '12px', lineHeight: '18px', color: color.fgFaint }}>
        {tr(locale, 'email.layout.link_fallback')}{' '}
        <Link href={a.url} style={{ color: color.fgMuted, textDecoration: 'underline', overflowWrap: 'anywhere' }}>{a.url}</Link>
      </Text>
    </Section>
  );
}

const cell = { padding: '10px 12px', fontSize: '14px', lineHeight: '20px', color: color.fg, borderBottom: `1px solid ${color.line}` } as const;

/** A table of figures; numbers right-aligned with tabular digits so the columns line up. */
function Table({ t }: { t: TableBlock['table'] }) {
  const align = (c: number) => (t.align[c] === 'right' ? 'right' : 'left') as 'left' | 'right';
  const num = (c: number) => (t.align[c] === 'right' || c > 0 ? { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' as const } : {});
  return (
    <table
      role="presentation" cellPadding={0} cellSpacing={0} width="100%"
      style={{ borderCollapse: 'separate', borderSpacing: 0, margin: '4px 0 20px', border: `1px solid ${color.line}`, borderRadius: '10px', overflow: 'hidden' }}
    >
      <thead>
        <tr>
          {t.head.map((h, c) => (
            <th key={c} align={align(c)} style={{ ...cell, ...(c > 0 ? { whiteSpace: 'nowrap' as const } : {}), backgroundColor: color.subtle, fontSize: '12px', fontWeight: 500, color: color.fgMuted, textAlign: align(c) }}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {t.rows.map((r, i) => (
          <tr key={i}>
            {r.map((v, c) => (
              <td key={c} align={align(c)} style={{ ...cell, ...num(c), textAlign: align(c), ...(i === t.rows.length - 1 && !t.foot ? { borderBottom: 'none' } : {}) }}>{v}</td>
            ))}
          </tr>
        ))}
      </tbody>
      {t.foot ? (
        <tfoot>
          <tr>
            {t.foot.map((v, c) => (
              <td key={c} align={align(c)} style={{ ...cell, ...num(c), backgroundColor: color.subtle, fontSize: '15px', fontWeight: 700, borderBottom: 'none', textAlign: align(c) }}>{v}</td>
            ))}
          </tr>
        </tfoot>
      ) : null}
    </table>
  );
}

/** The sender's logo when given (a firm writing to its SPs), else Tabula's; the name as text when no image can be had. */
function Logo({ logo }: { logo?: HeaderLogo | undefined }) {
  const src = logoUrl();
  const img = logo ?? (src ? { src, alt: 'Tabula', ...LOGO_SIZE } : undefined);
  return (
    <Section style={{ padding: '28px 32px 0' }}>
      {img ? (
        <Img src={img.src} width={img.width} height={img.height} alt={img.alt} style={{ display: 'block', border: 0, height: `${img.height}px`, width: `${img.width}px` }} />
      ) : (
        <Text style={{ margin: 0, fontSize: '22px', lineHeight: '32px', fontWeight: 600, letterSpacing: '-0.01em', color: color.accent }}>
          tabula<span style={{ color: color.highlight }}>.</span>
        </Text>
      )}
    </Section>
  );
}

/**
 * The frame every email shares: a white card on the app's warm grey, the logo at the top of the card and a short
 * footer under it. Table-based and inline-styled (React Email) so Gmail, Outlook and Apple Mail draw it the same; light
 * only, so clients that force dark mode do not turn the ink logo black on black.
 */
export function EmailShell({ locale, subject, preview, variant = 'platform', footer, logo, children }: {
  locale: Locale; subject: string; preview: string; variant?: EmailVariant; footer?: string | undefined; logo?: HeaderLogo | undefined; children: ReactNode;
}) {
  const platform = variant === 'platform';
  return (
    <Html lang={htmlLang(locale)}>
      <Head>
        <title>{subject}</title>
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light" />
      </Head>
      <Preview>{preview}</Preview>
      <Body style={{ margin: 0, padding: '32px 0', backgroundColor: color.bg, fontFamily: font, WebkitFontSmoothing: 'antialiased' }}>
        <Container style={{ maxWidth: '584px', margin: '0 auto', padding: '0 12px' }}>
          <Section style={{ backgroundColor: color.surface, border: `1px solid ${color.line}`, borderRadius: '14px' }}>
            {platform ? <Logo logo={logo} /> : null}
            <Section style={{ padding: platform ? '24px 32px 16px' : '32px 32px 16px' }}>{children}</Section>
          </Section>
          {platform ? (
            <Section style={{ padding: '20px 32px 0' }}>
              {footer ? <Text style={{ margin: '0 0 6px', fontSize: '12px', lineHeight: '18px', color: color.fgFaint, textAlign: 'center' }}>{footer}</Text> : null}
              <Text style={{ margin: 0, fontSize: '12px', lineHeight: '18px', color: color.fgFaint, textAlign: 'center' }}>
                <span style={{ color: color.highlight }}>●</span>&nbsp; {tr(locale, 'email.layout.footer')}
              </Text>
            </Section>
          ) : null}
        </Container>
      </Body>
    </Html>
  );
}

export function EmailDocument({ lang, subject, heading, blocks, variant = 'platform', logo }: {
  lang: string; subject: string; heading?: string | undefined; blocks: MailBlock[]; variant?: EmailVariant; logo?: HeaderLogo | undefined;
}) {
  const locale = toLocale(lang);
  return (
    <EmailShell locale={locale} subject={subject} preview={firstLine(blocks) ?? subject} variant={variant} logo={logo}>
      {heading ? <Text style={{ margin: '0 0 16px', fontSize: '22px', lineHeight: '30px', fontWeight: 600, letterSpacing: '-0.01em', color: color.fg }}>{heading}</Text> : null}
      {blocks.map((b, i) => (isTable(b) ? <Table key={i} t={b.table} /> : isAction(b) ? <Action key={i} a={b.action} locale={locale} /> : <Paragraph key={i} block={b} />))}
    </EmailShell>
  );
}

export type RenderOptions = {
  /** `plain` for mail an SP sends to its own customers. */
  variant?: EmailVariant;
  /** The sender's logo in place of Tabula's (`firmLogo`); its file must go with the mail as an inline attachment. */
  logo?: HeaderLogo | undefined;
};

/** The HTML part of an email. */
export function renderHtml(c: { subject: string; blocks: MailBlock[]; heading?: string | undefined }, lang: string, o: RenderOptions = {}): Promise<string> {
  return render(<EmailDocument lang={lang} subject={c.subject} heading={c.heading} blocks={c.blocks} variant={o.variant ?? 'platform'} logo={o.logo} />);
}
