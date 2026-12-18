import { describe, expect, it } from 'vitest';
import { translate } from '@sp/messages';
import { readFileSync } from 'node:fs';
import { configureEmailBrand, firmLogo, isAction, accessAlreadyRegisteredEmail, accessApprovedEmail, accessRegisteredAlertEmail, accessRequestAlertEmail, accessRequestReceivedEmail, renderVerificationHtml, verificationCodeEmail, blocksToText, isTable, exportReadyEmail, invitationEmail, notificationEmail, obligationsEmail, renderHtml, userBlocks, userMessageEmail } from './index';

const lines = [
  { kind: 'CONTRIBUTIONS' as const, period: '2026-11', amount: '120.50', due: '2026-12-15', arrears: false },
  { kind: 'INCOME_TAX' as const, period: '2026-11', amount: '80.00', due: '2026-12-15', arrears: false },
  { kind: 'CONTRIBUTIONS' as const, period: '2026-10', amount: '120.50', due: '2026-11-15', arrears: true },
];

describe('plain text keeps today\'s wording', () => {
  it('obligations email', () => {
    const e = obligationsEmail({ firm: 'Biro A', ownerFirstName: 'Marko', month: '2026-11', lines, summary: { income: '5000.00', expenses: '1200.00', ytd: '40000.00', percent: 32.5 }, correction: false });
    expect(e.subject).toMatchInlineSnapshot(`"Obaveze za Novembar 2026: ukupno 321,00 KM – Biro A"`);
    expect(e.text).toMatchInlineSnapshot(`
      "Poštovani Marko,

      u nastavku su Vaše obaveze za Novembar 2026.

      Obaveza                       Period         Rok za uplatu      Iznos
      ---------------------------------------------------------------------
      Doprinosi                     Novembar 2026  15.12.2026     120,50 KM
      Porez na dohodak              Novembar 2026  15.12.2026      80,00 KM
      Doprinosi (ranije neplaćeno)  Oktobar 2026   15.11.2026     120,50 KM
      ---------------------------------------------------------------------
      Ukupno za uplatu                                            321,00 KM

      Prihod u mjesecu: 5.000,00 KM, rashod: 1.200,00 KM. Ukupni prihod od početka godine: 40.000,00 KM (33% limita).

      Biro A
      Ovo je automatska poruka."
    `);
    expect(e.total).toBe('321.00');
    expect(e.monthAmount).toBe('200.50');
  });

  it('correction without summary and arrears', () => {
    const e = obligationsEmail({ firm: 'Biro A', ownerFirstName: 'Ana', month: '2026-11', lines: lines.slice(0, 2), correction: true });
    expect(e.subject).toMatchInlineSnapshot(`"Ispravka obaveza za Novembar 2026: ukupno 200,50 KM – Biro A"`);
    expect(e.text).toMatchInlineSnapshot(`
      "Poštovani Ana,

      obaveze za Novembar 2026 su se promijenile nakon prethodne poruke. Ovo su ispravljeni iznosi.

      Obaveza           Period         Rok za uplatu      Iznos
      ---------------------------------------------------------
      Doprinosi         Novembar 2026  15.12.2026     120,50 KM
      Porez na dohodak  Novembar 2026  15.12.2026      80,00 KM
      ---------------------------------------------------------
      Ukupno za uplatu                                200,50 KM

      Biro A
      Ovo je automatska poruka."
    `);
  });

  it('invitation = body, blank line, footer', () => {
    const p = { firm: 'Biro A', inviter: 'Ivana', role: 'Računovođa', sp: 'SP Marko', link: 'https://app.test/invite?token=abc' };
    const e = invitationEmail({ kind: 'sp', ...p, expires: '21.12.2026' });
    expect(e.text).toBe(`${translate('ba', 'email.invite_sp_body', p)}\n\n${translate('ba', 'email.invite_footer', { date: '21.12.2026' })}`);
    expect(e.subject).toBe(translate('ba', 'email.invite_sp_subject', p));
    expect(invitationEmail({ kind: 'member', ...p, expires: '21.12.2026' }).text).toContain('Prihvatite poziv: https://app.test/invite?token=abc');
  });

  it('export ready', () => {
    const e = exportReadyEmail({ file: 'podaci.zip', hours: 48 });
    expect(e.text).toBe(translate('ba', 'email.export_ready_body', { file: 'podaci.zip', hours: 48 }));
  });

  it('notification: body, action link, settings footer; no footer for critical ones', () => {
    const full = notificationEmail({ title: 'Naslov', body: 'Tijelo', actionUrl: 'https://app.test/x', settingsUrl: 'https://app.test/notifications' });
    expect(full.text).toBe(`Tijelo\n\nhttps://app.test/x\n\n${translate('ba', 'notifications.email.footer', { url: 'https://app.test/notifications' })}`);
    expect(notificationEmail({ title: 'N', body: 'T' }).text).toBe('T');
  });

  it('user text is passed through byte for byte', () => {
    const msg = 'Poštovani,\n\nu prilogu je faktura 001/2026.\n\nSrdačan pozdrav,\nFirma';
    expect(blocksToText(userBlocks(msg))).toBe(msg);
    expect(userMessageEmail({ subject: 'S', message: msg }).text).toBe(msg);
  });
});

describe('html', () => {
  it('renders the same words, escapes user text and links URLs', async () => {
    const e = userMessageEmail({ subject: 'Faktura', message: 'Poštovani <b>x</b> & ostali\nhttps://app.test/p?a=1&b=2' });
    const html = await renderHtml(e, 'ba');
    // `ba` is the app's key for Bosnian; the HTML tag is `bs` (`ba` would be Bashkir).
    expect(html).toContain('lang="bs"');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt; &amp; ostali');
    expect(html).not.toContain('<b>x</b>');
    expect(html).toContain('href="https://app.test/p?a=1&amp;b=2"');
    expect(html).toContain('<br');
  });

  it('obligations html carries every paragraph line and every table cell', async () => {
    const e = obligationsEmail({ firm: 'Biro A', ownerFirstName: 'Marko', month: '2026-11', lines, correction: false });
    const html = (await renderHtml(e, 'ba')).replace(/<!-- -->/g, '');
    const texts = e.blocks.flatMap((b) => (isTable(b) ? [...b.table.head, ...b.table.rows.flat(), ...(b.table.foot ?? [])] : b.lines)).filter(Boolean);
    for (const t of texts) expect(html).toContain(t.replace(/&/g, '&amp;'));
    // The obligations are a real table: one row per obligation plus the total row.
    expect(html.match(/<tr/g)?.length).toBeGreaterThanOrEqual(lines.length + 2);
    expect(html).toContain('<tfoot');
  });
});

describe('brand frame', () => {
  const p = { firm: 'Biro A', inviter: 'Ivana', role: 'Računovođa', sp: 'SP Marko', link: 'https://app.test/invite?token=abc' };

  it('platform mail has the logo from the web origin and the Tabula footer', async () => {
    configureEmailBrand({ assetsOrigin: 'https://app.test/' });
    const html = await renderHtml(exportReadyEmail({ file: 'podaci.zip', hours: 48 }), 'ba');
    expect(html).toContain('src="https://app.test/brand/tabula-logo-email.png"');
    expect(html).toContain(translate('ba', 'email.layout.footer'));
    configureEmailBrand({ assetsOrigin: '' });
    expect(await renderHtml(exportReadyEmail({ file: 'podaci.zip', hours: 48 }), 'ba')).not.toContain('<img');
  });

  it('an invoice to a customer carries no Tabula branding', async () => {
    configureEmailBrand({ assetsOrigin: 'https://app.test' });
    const html = await renderHtml(userMessageEmail({ subject: 'Faktura', message: 'Poštovani,\n\nu prilogu je faktura.' }), 'ba', { variant: 'plain' });
    expect(html).not.toContain('tabula-logo');
    expect(html).not.toContain(translate('ba', 'email.layout.footer'));
    configureEmailBrand({ assetsOrigin: '' });
  });

  it('the link to follow becomes a button; the plain text is unchanged', async () => {
    const e = invitationEmail({ kind: 'member', ...p, expires: '21.12.2026' });
    const action = e.blocks.find(isAction);
    expect(action?.action).toMatchObject({ label: 'Prihvatite poziv', url: p.link, lead: [] });
    expect(e.text).toBe(`${translate('ba', 'email.invite_member_body', p)}\n\n${translate('ba', 'email.invite_footer', { date: '21.12.2026' })}`);
    const html = await renderHtml(e, 'ba');
    expect(html).toMatch(/<a href="https:\/\/app\.test\/invite\?token=abc"[^>]*>.*Prihvatite poziv/s);

    // A link on a line of its own takes the template's label and keeps the sentence above it.
    const approved = accessApprovedEmail({ name: 'Ana', link: 'http://app.test/signup?access=t', expires: '29.12.2026' });
    expect(approved.blocks.find(isAction)?.action).toMatchObject({ label: translate('ba', 'email.action.open_account'), url: 'http://app.test/signup?access=t' });
    expect(approved.blocks.find(isAction)?.action.lead).toHaveLength(1);
  });

  it('a firm writing to its SPs heads the email with its own logo, sent inline', async () => {
    const png = readFileSync(new URL('../../../apps/web/public/brand/tabula-logo-email.png', import.meta.url));
    const brand = firmLogo(`data:image/png;base64,${png.toString('base64')}`, 'Biro A')!;
    // 468 × 128 fits the 200 × 48 box at 176 × 48.
    expect(brand.logo).toEqual({ src: 'cid:firm-logo', alt: 'Biro A', width: 176, height: 48 });
    expect(brand.attachment).toMatchObject({ filename: 'logo.png', contentType: 'image/png', contentId: 'firm-logo' });
    expect(brand.attachment.content.equals(png)).toBe(true);
    configureEmailBrand({ assetsOrigin: 'https://app.test' });
    const html = await renderHtml(exportReadyEmail({ file: 'a.zip', hours: 1 }), 'ba', { logo: brand.logo });
    expect(html).toContain('src="cid:firm-logo"');
    expect(html).toContain('alt="Biro A"');
    expect(html).not.toContain('tabula-logo-email.png');
    configureEmailBrand({ assetsOrigin: '' });
    // No logo, or something that is not a PNG or JPEG: Tabula's logo stays.
    expect(firmLogo(null, 'Biro A')).toBeUndefined();
    expect(firmLogo('data:image/png;base64,AAAA', 'Biro A')).toBeUndefined();
  });

  it('a notification shows its title and an open-in-app button', async () => {
    const n = notificationEmail({ title: 'Naslov', body: 'Tijelo', actionUrl: 'https://app.test/x', settingsUrl: 'https://app.test/notifications' });
    expect(n.heading).toBe('Naslov');
    expect(n.blocks.find(isAction)?.action.label).toBe(translate('ba', 'email.action.open'));
    const html = await renderHtml(n, 'ba');
    expect(html).toContain('>Naslov</p>');
  });
});

describe('verification code email', () => {
  it('puts the code in the subject, the text and the HTML, in both languages', async () => {
    for (const locale of ['ba', 'en'] as const) {
      const e = verificationCodeEmail({ name: 'Marko', code: '482916', minutes: 10 }, locale);
      expect(e.subject).toContain('482916');
      expect(e.text).toContain('482916');
      const html = await renderVerificationHtml({ name: 'Marko', code: '482916', minutes: 10 }, locale);
      for (const d of '482916') expect(html).toContain(`>${d}<`);
      expect(html).toContain('Marko');
      expect(html).not.toContain('undefined');
    }
  });
});

describe('access request mails (tech spec 15 §15.8)', () => {
  const alert = {
    firstName: 'Ana',
    lastName: 'Kovač',
    email: 'ana@biro.test',
    phone: '065 123 456',
    firm: 'Biro Ana',
    city: '',
    band: '11 do 30',
    tool: 'Excel',
    channel: 'Viber',
    message: '',
    time: '15.12.2026 10:00',
    link: 'http://app.test/access-review?token=abc',
  };

  it('alerts the operator with every field and the review link', () => {
    const e = accessRequestAlertEmail(alert);
    expect(e.subject).toBe('Novi zahtjev za pristup: Biro Ana (Ana Kovač)');
    for (const v of [
      'ana@biro.test',
      '065 123 456',
      '11 do 30',
      'Excel',
      'Viber',
      '15.12.2026 10:00',
      'http://app.test/access-review?token=abc',
    ])
      expect(e.text).toContain(v);
    expect(e.text).not.toContain('odbijen');
    expect(accessRequestAlertEmail({ ...alert, previousDeclined: '01.12.2026' }).text).toContain(
      'odbijen 01.12.2026',
    );
  });

  it('writes to the requester in their language', () => {
    expect(accessRequestReceivedEmail({ name: 'Ana', firm: 'Biro Ana' }).text).toContain(
      'u roku od jednog radnog dana',
    );
    expect(accessRequestReceivedEmail({ name: 'Ana', firm: 'Biro Ana' }, 'en').subject).toBe(
      'We have received your access request',
    );
    const approved = accessApprovedEmail({
      name: 'Ana',
      link: 'http://app.test/signup?access=t',
      expires: '29.12.2026',
    });
    expect(approved.text).toContain('http://app.test/signup?access=t');
    expect(approved.text).toContain('29.12.2026');
    expect(accessAlreadyRegisteredEmail({ link: 'http://app.test/' }).subject).toBe(
      'Već imate nalog',
    );
  });

  it('tells the operator a requester finished registration', () => {
    const e = accessRegisteredAlertEmail({
      firstName: 'Ana',
      lastName: 'Kovač',
      firm: 'Biro Ana',
      email: 'ana@biro.test',
      phone: '065',
    });
    expect(e.subject).toBe('Ana Kovač (Biro Ana) je završio/la registraciju');
  });
});
