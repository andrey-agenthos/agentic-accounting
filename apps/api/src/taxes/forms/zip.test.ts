import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { zip } from './zip';

describe('zip', () => {
  it('writes an archive that unzip reads back byte for byte', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zip-'));
    const a = Buffer.from('prvi fajl');
    const b = Buffer.from([0, 1, 2, 250, 251]);
    writeFileSync(join(dir, 'a.zip'), zip([{ name: 'Cevap/a.txt', bytes: a }, { name: 'b.bin', bytes: b }]));
    execFileSync('unzip', ['-q', join(dir, 'a.zip'), '-d', join(dir, 'out')]);
    expect(readFileSync(join(dir, 'out', 'Cevap', 'a.txt'))).toEqual(a);
    expect(readFileSync(join(dir, 'out', 'b.bin'))).toEqual(b);
    expect(execFileSync('unzip', ['-tq', join(dir, 'a.zip')]).toString()).toContain('No errors');
  });
  it('marks names as UTF-8', () => {
    const out = zip([{ name: 'Ćevap.txt', bytes: Buffer.from('x') }]);
    expect(out.readUInt16LE(6) & 0x0800).toBe(0x0800);
    expect(out.includes(Buffer.from('Ćevap.txt', 'utf8'))).toBe(true);
  });
  it('writes a valid empty archive', () => {
    expect(zip([]).length).toBe(22);
  });
});
