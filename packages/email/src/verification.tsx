/** @jsxRuntime automatic */
/** @jsxImportSource react */
import { Column, Hr, Row, Text } from '@react-email/components';
import { render } from '@react-email/render';
import { translate, type Locale, type MessageKey } from '@sp/messages';
import { blocksToText, para, type Composed } from './blocks';
import { color, mono } from './brand';
import { EmailShell } from './layout';

const tr = (locale: Locale, key: string, params?: Record<string, string | number>) => translate(locale, key as MessageKey, params);

export type VerificationCodeInput = { name: string; code: string; minutes: number };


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
              width: '46px', height: '58px', lineHeight: '58px', textAlign: 'center', fontFamily: mono, fontSize: '28px', fontWeight: 700,
              color: color.accent, backgroundColor: color.subtle, border: `1px solid ${color.lineStrong}`, borderRadius: '10px',
            }}
          >
            {d}
          </div>
        </Column>
      ))}
    </Row>
  );
}

/** The shared Tabula frame (layout.tsx) with the code in boxes; the plain text mirrors it. */
export function VerificationDocument({ i, locale }: { i: VerificationCodeInput; locale: Locale }) {
  const p = { name: i.name, code: i.code, minutes: i.minutes };
  const muted = { fontSize: '13px', lineHeight: '20px', color: color.fgMuted } as const;
  return (
    <EmailShell locale={locale} subject={tr(locale, 'email.verify_subject', p)} preview={tr(locale, 'email.verify_preheader', p)} footer={tr(locale, 'email.verify_footer', p)}>
      <Text style={{ margin: '0 0 16px', fontSize: '22px', lineHeight: '30px', fontWeight: 600, letterSpacing: '-0.01em', color: color.fg }}>{tr(locale, 'email.verify_title', p)}</Text>
      <Text style={{ margin: '0 0 6px', fontSize: '15px', lineHeight: '24px', color: color.fg }}>{tr(locale, 'email.verify_greeting', p)}</Text>
      <Text style={{ margin: '0 0 24px', fontSize: '15px', lineHeight: '24px', color: color.fg }}>{tr(locale, 'email.verify_intro', p)}</Text>
      <Code code={i.code} />
      <Text style={{ ...muted, margin: '20px 0 0', textAlign: 'center' }}>{tr(locale, 'email.verify_expires', p)}</Text>
      <Hr style={{ margin: '28px 0 20px', borderColor: color.line }} />
      <Text style={{ ...muted, margin: '0 0 10px' }}>{tr(locale, 'email.verify_ignore', p)}</Text>
      <Text style={{ ...muted, margin: '0 0 8px' }}>{tr(locale, 'email.verify_security', p)}</Text>
    </EmailShell>
  );
}

export function renderVerificationHtml(i: VerificationCodeInput, locale: Locale = 'ba'): Promise<string> {
  return render(<VerificationDocument i={i} locale={locale} />);
}
