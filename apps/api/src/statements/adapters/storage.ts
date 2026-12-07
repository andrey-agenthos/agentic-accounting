import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Storage } from '../ports';

/** HMAC over method, key and expiry: the whole authorization of a signed URL (the route holds no session). */
export const signToken = (secret: string, method: 'PUT' | 'GET', key: string, expires: number): string =>
  createHmac('sha256', secret).update(`${method}\n${key}\n${expires}`).digest('base64url');

export function verifyToken(secret: string, method: 'PUT' | 'GET', key: string, expires: number, signature: string): boolean {
  if (!Number.isFinite(expires) || expires < Date.now()) return false;
  const a = Buffer.from(signToken(secret, method, key, expires));
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Shared by the local adapters: signed URLs point at the API's own `/api/storage` route (see `storage.routes.ts`). */
abstract class SignedUrlStorage implements Storage {
  constructor(private readonly secret: string, private readonly baseUrl: string) {}
  abstract put(key: string, bytes: Uint8Array): Promise<void>;
  abstract read(key: string): Promise<Uint8Array | undefined>;
  abstract head(key: string): Promise<{ size: number } | undefined>;
  abstract delete(key: string): Promise<void>;

  private url(method: 'PUT' | 'GET', key: string, ttlSeconds: number): { url: string; expiresAt: Date } {
    const expires = Date.now() + ttlSeconds * 1000;
    const q = new URLSearchParams({ key, e: String(expires), s: signToken(this.secret, method, key, expires) });
    return { url: `${this.baseUrl.replace(/\/$/, '')}/api/storage?${q}`, expiresAt: new Date(expires) };
  }
  signPut(key: string, ttlSeconds: number) {
    return Promise.resolve(this.url('PUT', key, Math.min(ttlSeconds, 900)));
  }
  signGet(key: string, ttlSeconds: number) {
    return Promise.resolve(this.url('GET', key, Math.min(ttlSeconds, 3600)).url);
  }
}

/** Tests: bytes in a Map. */
export class MemoryStorage extends SignedUrlStorage {
  readonly files = new Map<string, Uint8Array>();
  async put(key: string, bytes: Uint8Array) { this.files.set(key, bytes); }
  async read(key: string) { return this.files.get(key); }
  async head(key: string) { const f = this.files.get(key); return f ? { size: f.byteLength } : undefined; }
  async delete(key: string) { this.files.delete(key); }
}

/** Development: files under a directory. Keys never leave it. */
export class LocalStorage extends SignedUrlStorage {
  private readonly root: string;
  constructor(secret: string, baseUrl: string, dir: string) {
    super(secret, baseUrl);
    this.root = resolve(dir);
  }
  private path(key: string): string {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error('storage key escapes the root');
    return p;
  }
  async put(key: string, bytes: Uint8Array) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, bytes);
  }
  async read(key: string) { return readFile(this.path(key)).catch(() => undefined); }
  async head(key: string) { return stat(this.path(key)).then((s) => ({ size: s.size }), () => undefined); }
  async delete(key: string) { await rm(this.path(key), { force: true }); }
}
