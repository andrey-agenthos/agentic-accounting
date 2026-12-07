import { AppError, can, type Role } from '@sp/contracts';
import { schema, sql, type Database } from '@sp/db';
import type { z } from 'zod';
import { assertSpAccess, chooseContext, loadContexts } from '../platform/access';
import { fieldErrorsOf } from '../platform/errors';
import type { ScopedContext, UserContext } from '../platform/operations';
import type { Env } from '../env';
import type { McpTool } from './mcp.tools';

export type McpCaller = { user: UserContext['user']; headers: Headers; requestId: string };

/**
 * Runs one read operation the way the HTTP pipeline does (tech spec 02 §2.3): context, permission, SP access, scoped
 * transaction with RLS on the normal `app_user` role. On top of that the transaction is READ ONLY, so even a
 * mis-flagged handler could not write. Each call leaves an audit event with `source = mcp`, committed on its own.
 */
export async function callTool(db: Database, env: Env, tool: McpTool, caller: McpCaller, rawArgs: unknown): Promise<unknown> {
  const { op, handler } = tool.binding;
  const parsed = tool.input.safeParse(rawArgs ?? {});
  if (!parsed.success) throw new AppError('VALIDATION_FAILED', undefined, fieldErrorsOf(parsed.error));
  const { firm_id: firmHint, body, ...params } = parsed.data as { firm_id?: string; body?: unknown } & Record<string, unknown>;
  const spId = op.scope === 'sp' ? ((params as { spId?: string }).spId ?? null) : null;

  const contexts = await loadContexts(db, caller.user.id);
  if (contexts.length === 0) throw new AppError('FORBIDDEN');
  const active = chooseContext(contexts, firmHint, spId);
  if (!active) throw new AppError('NOT_FOUND');
  const role: Role = active.role;
  const actor = { type: role === 'SP_USER' ? ('sp_user' as const) : ('member' as const), id: caller.user.id };
  const scope = { firmId: active.firm_id, spId: role === 'SP_USER' ? (active.sp_id ?? undefined) : undefined, actor };

  const audit = (outcome: string) =>
    db.runInScope(scope, (tx) =>
      tx.insert(schema.auditEvent).values({
        firmId: active.firm_id,
        spId,
        actorType: actor.type,
        actorId: actor.id,
        action: `mcp.${op.name}`,
        entity: 'operation',
        entityId: null,
        before: null,
        after: { outcome, params },
        source: 'mcp',
        requestId: caller.requestId,
      }),
    );

  try {
    if (op.permission && !can(role, op.permission)) throw new AppError('FORBIDDEN');
    const output = await db.runInScope(scope, async (tx) => {
      await tx.execute(sql`SET TRANSACTION READ ONLY`);
      if (spId) await assertSpAccess(tx, { role, userId: caller.user.id, firmId: active.firm_id }, spId);
      const ctx: ScopedContext = {
        requestId: caller.requestId, env, db, headers: caller.headers, setCookies: () => {}, user: caller.user,
        tx, firmId: active.firm_id, role, actor, spId,
        afterCommit: () => { throw new Error('afterCommit in a read-only MCP call'); },
      };
      return handler(ctx as never, { params: Object.keys(params).length > 0 ? params : undefined, body });
    });
    await audit('ok');
    return (op.output as z.ZodType).parse(output);
  } catch (err) {
    await audit(err instanceof AppError ? err.code : 'INTERNAL').catch(() => undefined);
    throw err;
  }
}
