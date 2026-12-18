/**
 * The Tabula look in email: the same palette as `packages/ui/src/tokens.css` (light theme), written out as hex because
 * mail clients do not read CSS variables. The accent is the logo's ink, the highlight is the logo's amber dot.
 */
export const color = {
  bg: '#f4f4f1',
  surface: '#ffffff',
  subtle: '#f8f8f6',
  line: '#e7e6e1',
  lineStrong: '#d6d5ce',
  fg: '#15171a',
  fgMuted: '#5f646c',
  fgFaint: '#8d9199',
  accent: '#14151a',
  accentFg: '#ffffff',
  highlight: '#f2a541',
} as const;

/** Inter is not on most machines and web fonts are dropped by Gmail and Outlook: Inter first, then the system font. */
export const font = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
export const mono = '"JetBrains Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace';

/** The logo PNG (4x of 117 × 32), served by the web app from `apps/web/public/brand`. */
export const LOGO_PATH = '/brand/tabula-logo-email.png';
export const LOGO_SIZE = { width: 117, height: 32 } as const;

let assetsOrigin = '';

/** Where the web app is served, so the logo has an absolute URL. The API sets it once at start-up (WEB_ORIGINS[0]). */
export function configureEmailBrand(o: { assetsOrigin: string }): void {
  assetsOrigin = o.assetsOrigin.replace(/\/$/, '');
}

/** The logo URL, or `undefined` before the origin is known: the header then shows the name as text. */
export const logoUrl = (): string | undefined => (assetsOrigin ? `${assetsOrigin}${LOGO_PATH}` : undefined);

/** A file that goes inline with the HTML part, referenced as `cid:{contentId}`. Same shape as the API's attachments. */
export type InlineImage = { filename: string; content: Buffer; contentType: string; contentId: string };

/** The logo at the top of the card: Tabula's, or the sender's (the accountancy firm writing to its SPs). */
export type HeaderLogo = { src: string; alt: string; width: number; height: number };

/** Pixel size of a PNG or JPEG, or `undefined` when the bytes are neither. */
export function imageSize(b: Buffer): { width: number; height: number } | undefined {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1]!;
      const len = b.readUInt16BE(i + 2);
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return undefined;
}

const FIRM_LOGO_CID = 'firm-logo';
const LOGO_BOX = { width: 200, height: 48 };

/**
 * The firm's logo for mail the firm sends to its SPs (obligations, SP invitation, notifications to SP users): the
 * header image and the inline file to attach. `undefined` when the firm has no logo (or it is unreadable): the
 * header then falls back to Tabula's.
 */
export function firmLogo(dataUrl: string | null | undefined, firmName: string): { logo: HeaderLogo; attachment: InlineImage } | undefined {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl ?? '');
  if (!m) return undefined;
  const content = Buffer.from(m[2]!, 'base64');
  const size = imageSize(content);
  if (!size || !size.width || !size.height) return undefined;
  // Fit the box (200 × 48) without upscaling.
  const scale = Math.min(LOGO_BOX.width / size.width, LOGO_BOX.height / size.height, 1);
  const ext = m[1] === 'png' ? 'png' : 'jpg';
  return {
    logo: { src: `cid:${FIRM_LOGO_CID}`, alt: firmName, width: Math.round(size.width * scale), height: Math.round(size.height * scale) },
    attachment: { filename: `logo.${ext}`, content, contentType: `image/${m[1]}`, contentId: FIRM_LOGO_CID },
  };
}
