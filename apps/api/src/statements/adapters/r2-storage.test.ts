import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../env';
import { R2Storage, StorageError, r2Endpoint } from './r2-storage';

/** A minimal in-process S3 server (path-style): enough of PUT, GET, HEAD and DELETE to exercise the adapter. Never leaves 127.0.0.1. */
const objects = new Map<string, { body: Buffer; type: string }>();
let failWith: number | undefined;
const seen: { method: string; url: string }[] = [];

const readBody = (req: IncomingMessage) => new Promise<Buffer>((resolve) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => resolve(Buffer.concat(chunks)));
});

let server: Server;
let endpoint: string;
const BUCKET = 'sp-test';

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x');
    seen.push({ method: req.method!, url: req.url! });
    if (failWith) { res.writeHead(failWith, { 'content-type': 'application/xml' }).end(`<Error><Code>${failWith === 403 ? 'AccessDenied' : 'InternalError'}</Code></Error>`); return; }
    const [, bucket, ...rest] = decodeURIComponent(url.pathname).split('/');
    const key = rest.join('/');
    if (bucket !== BUCKET) { res.writeHead(404, { 'content-type': 'application/xml' }).end('<Error><Code>NoSuchBucket</Code></Error>'); return; }
    const obj = objects.get(key);
    if (req.method === 'PUT') {
      objects.set(key, { body: await readBody(req), type: String(req.headers['content-type'] ?? '') });
      res.writeHead(200, { etag: '"x"' }).end();
    } else if (req.method === 'GET' && obj) {
      res.writeHead(200, { 'content-length': obj.body.length, 'content-type': obj.type }).end(obj.body);
    } else if (req.method === 'HEAD' && obj) {
      res.writeHead(200, { 'content-length': obj.body.length }).end();
    } else if (req.method === 'DELETE') {
      objects.delete(key);
      res.writeHead(204).end();
    } else if (req.method === 'HEAD') {
      res.writeHead(404).end();
    } else {
      res.writeHead(404, { 'content-type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { objects.clear(); failWith = undefined; seen.length = 0; });

const make = () => new R2Storage({ accountId: 'acc', accessKeyId: 'AKIATEST', secretAccessKey: 'secret', bucket: BUCKET, endpoint });
const KEY = 'firm1/sp1/statements/2026-12/abc.pdf';

describe('R2Storage', () => {
  it('puts, reads, heads and deletes through the S3 API', async () => {
    const s = make();
    await s.put(KEY, new TextEncoder().encode('hello'));
    expect(await s.head(KEY)).toEqual({ size: 5 });
    expect(new TextDecoder().decode(await s.read(KEY))).toBe('hello');
    await s.delete(KEY);
    expect(await s.head(KEY)).toBeUndefined();
    expect(await s.read(KEY)).toBeUndefined();
  });

  it('delete of a missing key is not an error', async () => {
    await expect(make().delete('firm1/sp1/none.pdf')).resolves.toBeUndefined();
  });

  it('presigns a PUT that a plain HTTP client can use, with content type and length signed', async () => {
    const { url, expiresAt } = await make().signPut(KEY, 600, { contentType: 'application/pdf', contentLength: 3 });
    const u = new URL(url);
    expect(u.origin).toBe(endpoint);
    expect(u.pathname).toBe(`/${BUCKET}/${KEY}`);
    expect(u.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(u.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toContain('content-type');
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
    expect(u.searchParams.get('X-Amz-Credential')).toMatch(/^AKIATEST\/\d{8}\/auto\/s3\/aws4_request$/);
    expect(u.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url).not.toContain('secret');
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now() + 590_000);

    const res = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: 'abc' });
    expect(res.status).toBe(200);
    expect(objects.get(KEY)?.type).toBe('application/pdf');
    expect(await make().head(KEY)).toEqual({ size: 3 });
  });

  it('caps the PUT ttl at 15 minutes and the GET ttl at 1 hour', async () => {
    const s = make();
    expect(new URL((await s.signPut(KEY, 99999)).url).searchParams.get('X-Amz-Expires')).toBe('900');
    expect(new URL(await s.signGet(KEY, 99999)).searchParams.get('X-Amz-Expires')).toBe('3600');
  });

  it('refuses an upload over 25 MB and unsafe keys', async () => {
    const s = make();
    await expect(s.signPut(KEY, 600, { contentLength: 26 * 1024 * 1024 })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    for (const bad of ['../x', '/abs', 'a//b', 'a/./b', '']) await expect(s.signGet(bad, 60)).rejects.toBeInstanceOf(StorageError);
  });

  it('presigns a GET that downloads the object', async () => {
    const s = make();
    await s.put(KEY, new TextEncoder().encode('pdf-bytes'));
    const url = await s.signGet(KEY, 300);
    const res = await fetch(url);
    expect(await res.text()).toBe('pdf-bytes');
  });

  it('maps provider errors to StorageError codes', async () => {
    const s = make();
    failWith = 403;
    await expect(s.put(KEY, new Uint8Array([1]))).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
    failWith = 400;
    await expect(s.head(KEY)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    failWith = 503;
    await expect(s.read(KEY)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    failWith = undefined;
    const wrongBucket = new R2Storage({ accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'nope', endpoint });
    await expect(wrongBucket.put(KEY, new Uint8Array([1]))).rejects.toMatchObject({ code: 'BUCKET_NOT_FOUND' });
  });

  it('defaults to the EU endpoint', () => {
    expect(r2Endpoint('abc123')).toBe('https://abc123.eu.r2.cloudflarestorage.com');
  });
});

describe('env for STORAGE_DRIVER=r2', () => {
  const base = { DATABASE_URL: 'postgres://x', AUTH_SECRET: 'x'.repeat(32), API_BASE_URL: 'http://localhost', WEB_ORIGINS: 'http://localhost' };
  it('requires the R2 variables', () => {
    expect(() => loadEnv({ ...base, STORAGE_DRIVER: 'r2' })).toThrow(/R2_ACCOUNT_ID/);
    const e = loadEnv({ ...base, STORAGE_DRIVER: 'r2', R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_BUCKET: 'b' });
    expect(e.R2_BUCKET).toBe('b');
  });
  it('does not require them for other drivers', () => {
    expect(loadEnv({ ...base, STORAGE_DRIVER: 'local' }).R2_BUCKET).toBeUndefined();
  });
});
