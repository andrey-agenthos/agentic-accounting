import type { z } from 'zod';
import type { ErrorCode } from './errors';
import type { Permission } from './permissions';

/**
 * public: no session. user: a session, no firm context yet. firm: `/firm/...`. sp: `/sp/:spId/...`
 * (the scope decides which RLS settings the request sets, tech spec 02 §2.2).
 */
export type OperationScope = 'public' | 'user' | 'firm' | 'sp';
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type Operation<
  Params extends z.ZodType | undefined = z.ZodType | undefined,
  Body extends z.ZodType | undefined = z.ZodType | undefined,
  Output extends z.ZodType = z.ZodType,
> = {
  name: string;
  method: HttpMethod;
  path: string;
  scope: OperationScope;
  permission?: Permission;
  params?: Params;
  body?: Body;
  output: Output;
  /** A read changes nothing (a list may be a POST because its filter AST is a body). Only reads may reach MCP. */
  read: boolean;
  errors: readonly ErrorCode[];
  idempotent?: boolean;
  /** Still allowed while the firm or SP is read-only (expired subscription, closed firm, ended SP): billing and exports. */
  allowWhenReadOnly?: boolean;
  events?: readonly string[];
  mcp?: { expose: boolean };
};

export type AnyOperation = Operation<z.ZodType | undefined, z.ZodType | undefined, z.ZodType>;

export function defineOperation<
  Params extends z.ZodType | undefined = undefined,
  Body extends z.ZodType | undefined = undefined,
  Output extends z.ZodType = z.ZodType,
>(op: Operation<Params, Body, Output>): Operation<Params, Body, Output> {
  if (op.scope !== 'public' && op.scope !== 'user' && !op.permission) {
    throw new Error(`Operation ${op.name} needs a permission`);
  }
  if (op.mcp?.expose && !op.read) throw new Error(`Operation ${op.name} mutates and cannot be exposed to MCP`);
  return op;
}

export type InferParams<Op> = Op extends Operation<infer P, any, any> ? (P extends z.ZodType ? z.infer<P> : undefined) : never;
export type InferBody<Op> = Op extends Operation<any, infer B, any> ? (B extends z.ZodType ? z.infer<B> : undefined) : never;
export type InferBodyInput<Op> = Op extends Operation<any, infer B, any> ? (B extends z.ZodType ? z.input<B> : undefined) : never;
export type InferOutput<Op> = Op extends Operation<any, any, infer O> ? z.infer<O> : never;
