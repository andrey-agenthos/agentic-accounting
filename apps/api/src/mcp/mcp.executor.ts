import { AppError, can, type Role } from '@sp/contracts';
import { sql, type Database } from '@sp/db';
import type { z } from 'zod';
import { assertSpAccess, chooseContext, loadContexts } from '../platform/access';
import { recordAudit } from '../platform/audit';
import { fieldErrorsOf } from '../platform/errors';
import type { ScopedContext, UserContext } from '../platform/operations';
import type { Env } from '../env';
import { maskOutput, maskPolicyFor } from './mcp.mask';
import type { McpTool } from './mcp.tools';

/** `context` is the one the user bound the connection to on the consent screen; the call never leaves it. */
export type McpCaller = { user: UserContext['user']; context: { firmId: string; spId: string | null }; headers: Headers; requestId: string };

/**
 * Runs one read operation the way the HTTP pipeline does (tech spec 02 §2.3): context, permission, SP access, scoped
 * transaction with RLS on the normal `app_user` role. On top of that the transaction is READ ONLY, so even a
 * mis-flagged handler could not write (a binding's idempotent `provision` step runs before it, in its own transaction). Each call leaves an audit event with `source = mcp`, committed on its own.
 * The output is masked for the caller's role before it leaves (`mcp.mask.ts`).
 */
export async function callTool(db: Database, env: Env, tool: McpTool, caller: McpCaller, rawArgs: unknown): Promise<unknown> {
  const { op, handler } = tool.binding;
  const parsed = tool.input.safeParse(rawArgs ?? {});
  if (!parsed.success) throw new AppError('VALIDATION_FAILED', undefined, fieldErrorsOf(parsed.error));
  const { firm_id: firmHint, body, ...params } = parsed.data as { firm_id?: string; body?: unknown } & Record<string, unknown>;
  const spId = op.scope === 'sp' ? ((params as { spId?: string }).spId ?? null) : null;

  // Narrowed to the bound context, checked against the live memberships: leaving the firm or losing the SP ends access.
  const contexts = (await loadContexts(db, caller.user.id)).filter((c) => c.firm_id === caller.context.firmId && c.sp_id === caller.context.spId);
  if (contexts.length === 0) throw new AppError('FORBIDDEN');
  const active = chooseContext(contexts, firmHint, spId);
  if (!active) throw new AppError('NOT_FOUND');
  const role: Role = active.role;
  const actor = { type: role === 'SP_USER' ? ('sp_user' as const) : ('member' as const), id: caller.user.id };
  const scope = { firmId: active.firm_id, spId: role === 'SP_USER' ? (active.sp_id ?? undefined) : undefined, actor };

  const audit = (outcome: string) =>
    db.runInScope(scope, (tx) =>
      recordAudit(tx, { firmId: active.firm_id, actor, requestId: caller.requestId }, {
        spId, action: `mcp.${op.name}`, entity: 'operation', entityId: null, after: { outcome, params }, source: 'mcp',
      }),
    );

  try {
    if (op.permission && !can(role, op.permission)) throw new AppError('FORBIDDEN');
    const input = { params: Object.keys(params).length > 0 ? params : undefined, body };
    const ctxFor = (tx: ScopedContext['tx'], afterCommit: ScopedContext['afterCommit']): ScopedContext => ({
      requestId: caller.requestId, env, db, headers: caller.headers, setCookies: () => {}, user: caller.user,
      tx, firmId: active.firm_id, role, actor, spId, afterCommit,
    });
    const noAfterCommit = () => { throw new Error('afterCommit in a read-only MCP call'); };
    // Idempotent setup some reads need (default rows, seeds, a monthly grant) runs in its own transaction, after the
    // same access check, so the read itself can stay READ ONLY.
    if (tool.binding.provision) {
      await db.runInScope(scope, async (tx) => {
        if (spId) await assertSpAccess(tx, { role, userId: caller.user.id, firmId: active.firm_id }, spId);
        await tool.binding.provision!(ctxFor(tx, noAfterCommit) as never, input);
      });
    }
    const output = await db.runInScope(scope, async (tx) => {
      await tx.execute(sql`SET TRANSACTION READ ONLY`);
      if (spId) await assertSpAccess(tx, { role, userId: caller.user.id, firmId: active.firm_id }, spId);
      return handler(ctxFor(tx, noAfterCommit) as never, input);
    });
    await audit('ok');
    return maskOutput((op.output as z.ZodType).parse(output), maskPolicyFor(role));
  } catch (err) {
    await audit(err instanceof AppError ? err.code : 'INTERNAL').catch(() => undefined);
    throw err;
  }
}
