import { Text, View } from '@react-pdf/renderer';
import type { ComponentProps, ReactNode } from 'react';

type Style = Exclude<NonNullable<ComponentProps<typeof View>['style']>, readonly unknown[]>;

/**
 * Drawing kit for the official layouts. The previous app drew the forms as HTML in a 1400 px wide column that was
 * fitted to an A4 landscape page (297 mm); `u()` converts those CSS pixels to PDF points on that page, so every size
 * below keeps the proportions of the original layout.
 */
export const PX = 802 / 1400; // usable width of an A4 landscape page (842 pt less margins) over the 1400 px of the original layout
export const u = (px: number): number => Math.round(px * PX * 100) / 100;
export const HAIR = 0.6;
export const BLACK = '#000';

export const text = (px: number, bold = false): Style => ({ fontSize: u(px), fontWeight: bold ? 'bold' : 'normal', lineHeight: 1.15 });

/** A row of single-character boxes (JIB, dates, codes). `value` is padded with empty boxes up to `count`. */
export function Boxes({ value, count, w = 18, h = 22, fs = 10, gap = 1, k = PX }: { value: string; count: number; w?: number; h?: number; fs?: number; gap?: number; k?: number }) {
  const u = (px: number): number => Math.round(px * k * 100) / 100;
  const chars = value.padEnd(count, ' ').slice(0, count).split('');
  return (
    <View style={{ flexDirection: 'row' }}>
      {chars.map((ch, i) => (
        <View key={i} style={{ width: u(w), height: u(h), borderWidth: HAIR, borderColor: BLACK, marginRight: u(gap), alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: u(fs) }}>{ch === ' ' ? '' : ch}</Text>
        </View>
      ))}
    </View>
  );
}

/** A square box with an `X` when ticked. */
export function Check({ on, w = 12, h = 12, k = PX }: { on: boolean; w?: number; h?: number; k?: number }) {
  const u = (px: number): number => Math.round(px * k * 100) / 100;
  return (
    <View style={{ width: u(w), height: u(h), borderWidth: HAIR, borderColor: BLACK, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: u(8) }}>{on ? 'X' : ''}</Text>
    </View>
  );
}

/** A round radio mark, filled when selected. */
export function Radio({ on, d = 11 }: { on: boolean; d?: number }) {
  return (
    <View style={{ width: u(d), height: u(d), borderRadius: u(d), borderWidth: HAIR, borderColor: BLACK, alignItems: 'center', justifyContent: 'center' }}>
      {on ? <View style={{ width: u(d - 5), height: u(d - 5), borderRadius: u(d), backgroundColor: BLACK }} /> : null}
    </View>
  );
}

/** One table cell with the thin border of the form; borders collapse because only right and bottom are drawn. */
export function Cell({ w, h, children, style, align = 'left', bold = false, fs = 9, fill }: { w: number | string; h?: number; children?: ReactNode; style?: Style; align?: 'left' | 'center' | 'right'; bold?: boolean; fs?: number; fill?: string }) {
  const inner = typeof children === 'string' || typeof children === 'number' ? <Text style={{ ...text(fs, bold), textAlign: align }}>{children}</Text> : children;
  return (
    <View style={{ width: w, height: h === undefined ? undefined : u(h), borderRightWidth: HAIR, borderBottomWidth: HAIR, borderColor: BLACK, padding: u(3), justifyContent: 'center', backgroundColor: fill, ...style }}>
      {inner}
    </View>
  );
}

/** Splits `YYYY-MM-DD` into the box groups; empty strings when there is no date. */
export const parts = (iso: string | null): { dd: string; mm: string; yy: string } => (iso ? { dd: iso.slice(8, 10), mm: iso.slice(5, 7), yy: iso.slice(2, 4) } : { dd: '', mm: '', yy: '' });
