import { z } from 'zod';
import type { AnyOperation } from '@sp/contracts';
import type { Binding } from '../platform/operations';

export type McpTool = {
  /** Tool name: the operation name with dots replaced (`customers.list` -> `customers_list`). */
  name: string;
  binding: Binding;
  /** Flat input: `firm_id`, the path params, and `body` when the operation has one. */
  input: z.ZodObject;
  inputJsonSchema: Record<string, unknown>;
};

const RESERVED = ['firm_id', 'body'];

/**
 * The single gate between the operation registry and MCP (tech spec 04 §4.6). An operation becomes a tool only when it
 * is a read, is explicitly marked `mcp: { expose: true }`, and needs a firm context. Everything else is invisible to
 * MCP, so a write operation can never be listed or called, whatever a client sends.
 */
export function isMcpExposed(op: AnyOperation): boolean {
  return op.read === true && op.mcp?.expose === true && (op.scope === 'firm' || op.scope === 'sp');
}

export function toolName(op: AnyOperation): string {
  return op.name.replaceAll('.', '_');
}

export function buildTools(bindings: Iterable<Binding>): McpTool[] {
  const tools: McpTool[] = [];
  for (const binding of bindings) {
    const { op } = binding;
    if (!isMcpExposed(op)) continue;
    const shape: Record<string, z.ZodType> = {
      firm_id: z.string().optional().describe('Firm to act in; only needed when you work in more than one firm'),
    };
    if (op.params) {
      if (!(op.params instanceof z.ZodObject)) throw new Error(`MCP: params of ${op.name} must be an object`);
      for (const [k, v] of Object.entries(op.params.shape)) {
        if (RESERVED.includes(k)) throw new Error(`MCP: param ${k} of ${op.name} is reserved`);
        shape[k] = v as z.ZodType;
      }
    }
    if (op.body) shape.body = op.body;
    const input = z.object(shape);
    const inputJsonSchema = z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
    tools.push({ name: toolName(op), binding, input, inputJsonSchema });
  }
  return tools;
}
