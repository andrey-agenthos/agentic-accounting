import { describe, expect, it } from 'vitest';
import { operations } from '@sp/contracts';
import type { Binding } from '../platform/operations';
import { buildTools, isMcpExposed } from './mcp.tools';

const bindings = (): Binding[] => operations.map((op) => ({ op, kind: 'scoped', handler: async () => ({}) }));

describe('MCP exposure guard (no database)', () => {
  it('only exposes operations that are reads and explicitly flagged', () => {
    const names = buildTools(bindings()).map((t) => t.binding.op);
    expect(names.length).toBeGreaterThan(0);
    for (const op of names) {
      expect(op.read, `${op.name} is exposed but not a read`).toBe(true);
      expect(op.mcp?.expose, `${op.name} is exposed without mcp.expose`).toBe(true);
    }
  });

  it('fails if any non-read operation is exposed', () => {
    const exposedWrites = operations.filter((op) => !op.read && isMcpExposed(op)).map((o) => o.name);
    expect(exposedWrites).toEqual([]);
    const tools = buildTools(bindings()).map((t) => t.binding.op.name);
    expect(tools.filter((n) => /\.(create|update|archive|unarchive|delete|invite|resend|revoke|disable|enable|remove|assign|activate|accept|change_role)/.test(n))).toEqual([]);
  });

  it('exposes every flagged read of firm or SP scope, so new slices appear without MCP changes', () => {
    const expected = operations.filter((o) => o.read && o.mcp?.expose && (o.scope === 'sp' || o.scope === 'firm')).map((o) => o.name).sort();
    expect(buildTools(bindings()).map((t) => t.binding.op.name).sort()).toEqual(expected);
  });

  it('does not expose a read that is not flagged', () => {
    const unflagged = operations.find((o) => o.read && !o.mcp?.expose && o.scope !== 'public');
    expect(unflagged).toBeDefined();
    expect(isMcpExposed(unflagged!)).toBe(false);
  });
});
