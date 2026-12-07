import { createRequire } from 'node:module';
import { Font } from '@react-pdf/renderer';

const require = createRequire(import.meta.url);
let ready = false;
/** DejaVu carries the Latin-Extended letters of Bosnian (č ć đ š ž); the PDF standard fonts do not. */
export function registerFonts(): void {
  if (ready) return;
  Font.register({
    family: 'DejaVu',
    fonts: [
      { src: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf') },
      { src: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'), fontWeight: 'bold' },
      { src: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Oblique.ttf'), fontStyle: 'italic' },
    ],
  });
  Font.registerHyphenationCallback((w) => [w]);
  ready = true;
}
