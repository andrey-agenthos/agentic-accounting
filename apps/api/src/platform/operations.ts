import { Injectable } from '@nestjs/common';
import type { AnyOperation, InferBody, InferOutput, InferParams, Role } from '@sp/contracts';
import type { Actor, Database, Tx } from '@sp/db';
import type { Env } from '../env';

export type PublicContext = {
  requestId: string;
  env: Env;
  db: Database;
  headers: Headers;
  /** Client address (the proxy chain is trusted), for rate limits and captcha. */
  ip?: string;
  /** Cookies to send back (sign-in, sign-out). */
  setCookies: (cookies: string[]) => void;
};
export type UserContext = PublicContext & { user: { id: string; email: string; name: string } };
/** Inside the scoped transaction (tech spec 03 §3.2); every query of a handler goes through `tx`. */
export type ScopedContext = UserContext & {
  tx: Tx;
  firmId: string;
  role: Role;
  actor: Actor;
  /** The SP of the path for `sp`-scoped operations. */
  spId: string | null;
  /**
   * Runs after the transaction commits (a failure is logged, never thrown): mail goes out only for changes that
   * were saved. A durable outbox replaces this when the worker exists (tech spec 05).
   */
  afterCommit: (fn: () => Promise<void>) => void;
};

type Input<Op> = { params: InferParams<Op>; body: InferBody<Op> };
export type Handler<Ctx, Op> = (ctx: Ctx, input: Input<Op>) => Promise<InferOutput<Op>>;

export type Binding = {
  op: AnyOperation;
  kind: 'public' | 'user' | 'scoped';
  handler: (ctx: never, input: { params: unknown; body: unknown }) => Promise<unknown>;
  /**
   * Idempotent setup a read needs before it can run without writing (default rows, a seed, a monthly grant). The HTTP
   * pipeline does not call it: the handler provisions on its own there. The read-only MCP executor runs it in its own
   * writable transaction first, then the handler in a READ ONLY one (tech spec 04 §4.6).
   */
  provision?: (ctx: never, input: { params: unknown; body: unknown }) => Promise<void>;
};

export type ScopedOptions<Op> = { provision?: (ctx: ScopedContext, input: Input<Op>) => Promise<void> };

/** Operation handlers register themselves here; the registrar checks the contract list is covered exactly. */
@Injectable()
export class OperationRegistry {
  readonly bindings = new Map<string, Binding>();

  private add(kind: Binding['kind'], op: AnyOperation, handler: Binding['handler'], provision?: Binding['provision']): void {
    const expected = op.scope === 'public' ? 'public' : op.scope === 'user' ? 'user' : 'scoped';
    if (expected !== kind) throw new Error(`Operation ${op.name} has scope ${op.scope} and cannot be bound as ${kind}`);
    if (this.bindings.has(op.name)) throw new Error(`Operation ${op.name} is bound twice`);
    if (provision && op.read !== true) throw new Error(`Operation ${op.name}: only a read can declare provision`);
    this.bindings.set(op.name, { op, kind, handler, ...(provision ? { provision } : {}) });
  }

  public<Op extends AnyOperation>(op: Op, handler: Handler<PublicContext, Op>): void {
    this.add('public', op, handler as Binding['handler']);
  }
  user<Op extends AnyOperation>(op: Op, handler: Handler<UserContext, Op>): void {
    this.add('user', op, handler as Binding['handler']);
  }
  scoped<Op extends AnyOperation>(op: Op, handler: Handler<ScopedContext, Op>, opts: ScopedOptions<Op> = {}): void {
    this.add('scoped', op, handler as Binding['handler'], opts.provision as Binding['provision']);
  }
}
