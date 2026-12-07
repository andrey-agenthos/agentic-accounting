import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './index';

const op = (over: object = {}) => ({ method: 'GET', path: '/sp/:spId/things', ...over }) as never;
const respond = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

describe('api client', () => {
  it('fills path params and sends JSON bodies', async () => {
    const f = respond(200, { ok: true });
    vi.stubGlobal('fetch', f);
    const client = createApiClient({ baseUrl: '/api' });
    await client.call(op({ method: 'POST' }), { params: { spId: 'a b' }, body: { x: 1 } } as never);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/sp/a%20b/things');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"x":1}');
  });

  it('turns an error envelope into ApiError and signals 401', async () => {
    vi.stubGlobal('fetch', respond(401, { error: { code: 'UNAUTHENTICATED', message_key: 'errors.UNAUTHENTICATED' }, request_id: 'r1' }));
    const onUnauthenticated = vi.fn();
    const client = createApiClient({ baseUrl: '/api', onUnauthenticated });
    const err = await client.call(op(), { params: { spId: '1' } } as never).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(401);
    expect(err.messageKey).toBe('errors.UNAUTHENTICATED');
    expect(onUnauthenticated).toHaveBeenCalled();
  });

  it('sends the active firm id', async () => {
    const f = respond(200, {});
    vi.stubGlobal('fetch', f);
    await createApiClient({ baseUrl: '/api', getFirmId: () => 'firm-1' }).call(op(), { params: { spId: '1' } } as never);
    expect(((f.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>)['x-firm-id']).toBe('firm-1');
  });

  it('reports a network failure as NETWORK', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('down'); }));
    const err = await createApiClient({ baseUrl: '/api' }).call(op(), { params: { spId: '1' } } as never).catch((e) => e);
    expect(err.code).toBe('NETWORK');
  });
});
