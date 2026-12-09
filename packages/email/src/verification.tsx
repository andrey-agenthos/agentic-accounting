/** @jsxRuntime automatic */
/** @jsxImportSource react */
import { Body, Column, Container, Head, Hr, Html, Preview, Row, Section, Text } from '@react-email/components';
import { render } from '@react-email/render';
import { translate, type Locale, type MessageKey } from '@sp/messages';
import { blocksToText, para, type Composed } from './blocks';

const tr = (locale: Locale, key: string, params?: Record<string, string | number>) => translate(locale, key as MessageKey, params);

export type VerificationCodeInput = { name: string; code: string; minutes: number };

const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const mono = '"SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace';
const ACCENT = '#3446d4';

/** The sign-up code email (business 05 §5.1.2): subject carries the code, plain text mirrors the HTML. */
export function verificationCodeEmail(i: VerificationCodeInput, locale: Locale = 'ba'): Composed & { code: string } {
  const p = { name: i.name, code: i.code, minutes: i.minutes };
  const blocks = [
    para(tr(locale, 'email.verify_greeting', p)),
    para(tr(locale, 'email.verify_intro', p)),
    para(i.code),
    para(tr(locale, 'email.verify_expires', p)),
    para(tr(locale, 'email.verify_ignore', p)),
    para(tr(locale, 'email.verify_security', p)),
  ];
  return { subject: tr(locale, 'email.verify_subject', p), blocks, text: blocksToText(blocks), code: i.code };
}

function Code({ code }: { code: string }) {
  return (
    <Row style={{ margin: '0 auto' }}>
      {code.split('').map((d, idx) => (
        <Column key={idx} align="center" style={{ padding: '0 4px' }}>
          <div
            style={{
              width: '46px', height: '58px', lineHeight: '58px', textAlign: 'center', fontFamily: mono, fontSize: '30px', fontWeight: 700,
              color: '#111827', backgroundColor: '#f4f5ff', border: '1px solid #d9dcf7', borderRadius: '10px',
            }}
          >
            {d}
          </div>
        </Column>
      ))}
    </Row>
  );
}

/** Table-based and inline-styled so it renders the same in Gmail, Outlook and Apple Mail. */
export function VerificationDocument({ i, locale }: { i: VerificationCodeInput; locale: Locale }) {
  const p = { name: i.name, code: i.code, minutes: i.minutes };
  const subject = tr(locale, 'email.verify_subject', p);
  return (
    <Html lang={locale === 'en' ? 'en' : locale === 'sr' ? 'sr-Latn' : 'bs'}>
      <Head><title>{subject}</title></Head>
      <Preview>{tr(locale, 'email.verify_preheader', p)}</Preview>
      <Body style={{ margin: 0, padding: '32px 0', backgroundColor: '#f3f4f6', fontFamily: font }}>
        <Container style={{ maxWidth: '520px', margin: '0 auto', padding: '0 16px' }}>
          <Text style={{ margin: '0 0 16px', textAlign: 'center', fontSize: '15px', fontWeight: 700, letterSpacing: '0.04em', color: '#111827' }}>
            {tr(locale, 'app.name')}
          </Text>
          <Section style={{ backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #e5e7eb', borderTop: `4px solid ${ACCENT}`, padding: '32px 28px' }}>
            <Text style={{ margin: '0 0 8px', fontSize: '22px', lineHeight: '28px', fontWeight: 700, color: '#111827' }}>{tr(locale, 'email.verify_title', p)}</Text>
            <Text style={{ margin: '0 0 6px', fontSize: '15px', lineHeight: '22px', color: '#111827' }}>{tr(locale, 'email.verify_greeting', p)}</Text>
            <Text style={{ margin: '0 0 24px', fontSize: '15px', lineHeight: '22px', color: '#374151' }}>{tr(locale, 'email.verify_intro', p)}</Text>
            <Code code={i.code} />
            <Text style={{ margin: '24px 0 0', textAlign: 'center', fontSize: '13px', lineHeight: '20px', color: '#6b7280' }}>{tr(locale, 'email.verify_expires', p)}</Text>
            <Hr style={{ margin: '28px 0 20px', borderColor: '#e5e7eb' }} />
            <Text style={{ margin: '0 0 10px', fontSize: '13px', lineHeight: '20px', color: '#6b7280' }}>{tr(locale, 'email.verify_ignore', p)}</Text>
            <Text style={{ margin: 0, fontSize: '13px', lineHeight: '20px', color: '#6b7280' }}>{tr(locale, 'email.verify_security', p)}</Text>
          </Section>
          <Text style={{ margin: '16px 0 0', textAlign: 'center', fontSize: '12px', lineHeight: '18px', color: '#9ca3af' }}>{tr(locale, 'email.verify_footer', p)}</Text>
        </Container>
      </Body>
    </Html>
  );
}

export function renderVerificationHtml(i: VerificationCodeInput, locale: Locale = 'ba'): Promise<string> {
  return render(<VerificationDocument i={i} locale={locale} />);
}
