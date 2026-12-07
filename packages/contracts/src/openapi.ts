import { z } from 'zod';
import type { AnyOperation } from './operation';

const json = (schema: z.ZodType, io: 'input' | 'output') => z.toJSONSchema(schema, { io, unrepresentable: 'any' });

/** OpenAPI 3.1 document generated from the registry (tech spec 02 §2.2). */
export function buildOpenApi(ops: readonly AnyOperation[], info: { title: string; version: string }) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of ops) {
    const path = op.path.replace(/:(\w+)/g, '{$1}');
    const parameters = [...op.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    paths[path] ??= {};
    paths[path][op.method.toLowerCase()] = {
      operationId: op.name,
      parameters,
      ...(op.body ? { requestBody: { required: true, content: { 'application/json': { schema: json(op.body, 'input') } } } } : {}),
      responses: {
        '200': { description: 'OK', content: { 'application/json': { schema: json(op.output, 'output') } } },
        ...Object.fromEntries(op.errors.map((code) => [code, { description: code }])),
      },
      'x-permission': op.permission,
      'x-scope': op.scope,
    };
  }
  return { openapi: '3.1.0', info, paths };
}
