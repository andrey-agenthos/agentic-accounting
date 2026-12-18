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
