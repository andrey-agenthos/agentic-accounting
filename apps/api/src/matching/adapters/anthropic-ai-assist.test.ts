import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../env';
import { buildAiPayload } from '../ai-payload';
import type { AiRequest } from '../ports';
import { AnthropicAiAssist, SYSTEM_PROMPT, costMicros, mapError, type AnthropicLike } from './anthropic-ai-assist';

const lineRow = (o: Record<string, unknown> = {}) => ({
  id: 'l1', postedAt: '2026-10-05', direction: 'IN', amount: '90.00', currency: 'BAM ', counterpartyName: 'AMAZON EU S.A R.L.',
  counterpartyAccount: 'LU280019400644750000', description: 'JMBG 0101990123456 uplata po fakturi 2026-014', reference: null, ...o,
}) as never;
const request = (): AiRequest => buildAiPayload(
  [lineRow(), lineRow({ id: 'l2', amount: '-12.00', direction: 'OUT', counterpartyName: 'Telekom', description: 'racun 555-000-0012345-67' })],
  [{ id: 'i1', number: '2026-014', customerName: 'Amazon Europe', openAmount: '90.00', currency: 'BAM', issueDate: '2026-09-20' } as never],
  [{ id: 'c1', name: 'Amazon Europe' }], ['CUSTOMER_PAYMENT', 'EXPENSE'],
);

type Params = Parameters<AnthropicLike['messages']['create']>[0];
const message = (text: string, over: Record<string, unknown> = {}) => ({
  id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', stop_sequence: null,
  content: [{ type: 'text', text }],
  usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, ...over,
}) as unknown as Anthropic.Message;
const answer = (id: string, over: Record<string, unknown> = {}) => ({
  line_id: id, class: 'CUSTOMER_PAYMENT', class_confidence: 0.9, customer_id: 'c1', invoice_ids: ['i1'], category_id: null, explanation: 'Isti iznos i broj fakture.', ...over,
});
function fake(respond: (p: Params) => Anthropic.Message | Promise<Anthropic.Message>) {
  const calls: { params: Params; options: unknown }[] = [];
  const client: AnthropicLike = { messages: { create: async (params, options) => { calls.push({ params, options }); return respond(params); } } };
  return { client, calls };
}

describe('AnthropicAiAssist', () => {
  it('sends a minimal, redacted prompt of a fixed shape (golden)', async () => {
    const f = fake(() => message(JSON.stringify({ answers: [answer('l1'), answer('l2', { class: 'EXPENSE', customer_id: null, invoice_ids: [] })] })));
    await new AnthropicAiAssist({ client: f.client, model: 'claude-haiku-5-5' }).suggest(request(), { timeoutMs: 5000 });
    const p = f.calls[0]!.params as unknown as { model: string; system: { text: string }[]; messages: { content: { text: string; cache_control?: unknown }[] }[]; output_config: { format: { type: string } } };
    expect(p.model).toBe('claude-haiku-5-5');
    expect(p.system[0]!.text).toBe(SYSTEM_PROMPT);
    expect(p.output_config.format.type).toBe('json_schema');
    const [context, lines] = p.messages[0]!.content;
    expect(context!.cache_control).toEqual({ type: 'ephemeral' });
    expect(context!.text).toMatchInlineSnapshot(`
      "CLASSES
      ["CUSTOMER_PAYMENT","EXPENSE"]

      INVOICES (open)
      [{"id":"i1","number":"2026-014","customer_name":"Amazon Europe","open_amount":"90.00","currency":"BAM","issue_date":"2026-09-20"}]

      CUSTOMERS
      [{"id":"c1","name":"Amazon Europe"}]"
    `);
    expect(lines!.text).toMatchInlineSnapshot(`
      "LINES
      [{"id":"l1","date":"2026-10-05","direction":"IN","amount":"90.00","currency":"BAM","counterparty_name":"AMAZON EU S.A R.L.","description":"JMBG […] uplata po fakturi 2026-014","reference":""},{"id":"l2","date":"2026-10-05","direction":"OUT","amount":"-12.00","currency":"BAM","counterparty_name":"Telekom","description":"racun […]","reference":""}]"
    `);
    const all = JSON.stringify(p);
    for (const secret of ['LU280019400644750000', '0101990123456', '555-000-0012345-67']) expect(all).not.toContain(secret);
  });

  it('parses the structured answers and reports tokens and cost, with timeout and retry options', async () => {
    const f = fake(() => message(JSON.stringify({ answers: [answer('l1'), answer('l2')] }), { usage: { input_tokens: 800, output_tokens: 200, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } }));
    const res = await new AnthropicAiAssist({ client: f.client, model: 'claude-haiku-5-5' }).suggest(request(), { timeoutMs: 7000 });
    expect(res.answers).toEqual([answer('l1'), answer('l2')]);
    expect(res.tokensIn).toBe(1800);
    expect(res.tokensOut).toBe(200);
    expect(res.costMicros).toBe(Math.ceil(800 * 0.1 + 1000 * 0.01 + 200 * 0.5));
    expect(f.calls[0]!.options).toEqual({ timeout: 7000, maxRetries: 1 });
  });

  it('caches per line: a repeat costs nothing, a changed candidate list re-runs the line', async () => {
    const f = fake((p) => {
      const text = JSON.stringify(p);
      return message(JSON.stringify({ answers: [text.includes('"id\\":\\"l1') ? answer('l1') : null, text.includes('"id\\":\\"l2') ? answer('l2') : null].filter(Boolean) }));
    });
    const ai = new AnthropicAiAssist({ client: f.client });
    await ai.suggest(request(), { timeoutMs: 1 });
    const again = await ai.suggest({ ...request(), lines: request().lines.map((l) => ({ ...l, id: `${l.id}-new` })) }, { timeoutMs: 1 });
    expect(f.calls).toHaveLength(1);
    expect(again.costMicros).toBe(0);
    expect((again.answers as { line_id: string }[]).map((a) => a.line_id)).toEqual(['l1-new', 'l2-new']);
    await ai.suggest({ ...request(), invoices: [] }, { timeoutMs: 1 });
    expect(f.calls).toHaveLength(2);
  });

  it('returns null answers (INVALID) for garbage, a refusal or a cut-off, but still reports spend', async () => {
    for (const m of [message('not json'), message('{"answers":[]}', { stop_reason: 'refusal' }), message('{"answers":[', { stop_reason: 'max_tokens' })]) {
      const res = await new AnthropicAiAssist({ client: fake(() => m).client }).suggest(request(), { timeoutMs: 1 });
      expect(res.answers).toBeNull();
      expect(res.tokensIn).toBe(1000);
    }
  });

  it('maps provider errors to stable messages without leaking details', async () => {
    const h = new Headers();
    expect(mapError(new Anthropic.APIConnectionTimeoutError()).message).toMatch(/timeout/);
    expect(mapError(Anthropic.APIError.generate(401, { error: { message: 'bad key sk-ant-secret' } }, 'bad key sk-ant-secret', h)).message).toBe('anthropic credentials rejected');
    expect(mapError(Anthropic.APIError.generate(429, {}, 'slow', h)).message).toBe('anthropic rate limited');
    expect(mapError(Anthropic.APIError.generate(500, {}, 'boom', h)).message).toBe('anthropic error 500');
    expect(mapError(new TypeError('x')).message).toBe('anthropic call failed');
    const ai = new AnthropicAiAssist({ client: fake(() => { throw new Anthropic.APIConnectionTimeoutError(); }).client });
    await expect(ai.suggest(request(), { timeoutMs: 1 })).rejects.toThrow(/timeout/);
  });

  it('prices cache reads and writes, and unknown models at the top rate', () => {
    expect(costMicros('claude-sonnet-5-5', { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 })).toBe(3000);
    expect(costMicros('mystery', { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })).toBe(60);
  });
});

describe('AI env', () => {
  const base = { NODE_ENV: 'test', DATABASE_URL: 'postgres://x', AUTH_SECRET: 'test-secret-test-secret-test-secret-0123', API_BASE_URL: 'http://localhost:3000', WEB_ORIGINS: 'http://localhost:5173' };
  it('defaults to off and demands the key for the anthropic driver', () => {
    expect(loadEnv(base).AI_DRIVER).toBe('off');
    expect(() => loadEnv({ ...base, AI_DRIVER: 'anthropic' })).toThrow(/ANTHROPIC_API_KEY/);
    expect(loadEnv({ ...base, AI_DRIVER: 'anthropic', ANTHROPIC_API_KEY: 'k' }).AI_MAX_CALLS_PER_FIRM_DAY).toBe(200);
  });
});
