import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { SignPutOptions, Storage } from '../ports';

export type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** Overrides the default EU endpoint (tests, or a custom domain). */
  endpoint?: string;
};

/** EU jurisdiction buckets live under `<account>.eu.r2.cloudflarestorage.com` (tech spec 01, decisions T-14 and T-19). */
export const r2Endpoint = (accountId: string): string => `https://${accountId}.eu.r2.cloudflarestorage.com`;

/** Upload ceiling; mirrors the 25 MB limit of the upload endpoints. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_PUT_TTL_SECONDS = 900;
export const MAX_GET_TTL_SECONDS = 3600;

/** A storage failure the callers can tell apart without knowing the S3 SDK. */
export class StorageError extends Error {
  constructor(readonly code: 'ACCESS_DENIED' | 'BUCKET_NOT_FOUND' | 'UNAVAILABLE' | 'INVALID_REQUEST', message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StorageError';
  }
}

type SdkError = { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };

function mapError(op: string, key: string, err: unknown): StorageError {
  const e = err as SdkError;
  const name = e?.name ?? e?.Code ?? '';
  const status = e?.$metadata?.httpStatusCode;
  const msg = `R2 ${op} failed for ${key}: ${name || status || 'unknown error'}`;
  if (name === 'NoSuchBucket') return new StorageError('BUCKET_NOT_FOUND', msg, { cause: err });
  if (status === 401 || status === 403 || name === 'AccessDenied' || name === 'InvalidAccessKeyId' || name === 'SignatureDoesNotMatch') {
    return new StorageError('ACCESS_DENIED', msg, { cause: err });
  }
  if (status === 400) return new StorageError('INVALID_REQUEST', msg, { cause: err });
  return new StorageError('UNAVAILABLE', msg, { cause: err });
}

const isNotFound = (err: unknown): boolean => {
  const e = err as SdkError;
  return e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.$metadata?.httpStatusCode === 404;
};

/** Keys are `{firm}/{sp}/{area}/...`: no empty, relative or absolute segments. */
export function assertSafeKey(key: string): void {
  if (!key || key.startsWith('/') || key.length > 1024 || key.split('/').some((s) => s === '' || s === '.' || s === '..')) {
    throw new StorageError('INVALID_REQUEST', 'invalid storage key');
  }
}

/**
 * Cloudflare R2 over its S3 API. Browsers upload straight to the signed PUT URL (tech spec 05 §5.4); the API never
 * proxies the bytes except for server-side `put`/`read` (generated PDFs, parser input).
 */
export class R2Storage implements Storage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: R2Config, client?: S3Client) {
    this.bucket = config.bucket;
    this.client =
      client ??
      new S3Client({
        region: 'auto',
        endpoint: config.endpoint ?? r2Endpoint(config.accountId),
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
        // R2 serves buckets path-style on the account endpoint.
        forcePathStyle: true,
        maxAttempts: 3,
      });
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    assertSafeKey(key);
    try {
      await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ContentLength: bytes.byteLength }));
    } catch (err) {
      throw mapError('put', key, err);
    }
  }

  async read(key: string): Promise<Uint8Array | undefined> {
    assertSafeKey(key);
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return res.Body ? await res.Body.transformToByteArray() : undefined;
    } catch (err) {
      if (isNotFound(err)) return undefined;
      throw mapError('read', key, err);
    }
  }

  async head(key: string): Promise<{ size: number } | undefined> {
    assertSafeKey(key);
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: res.ContentLength ?? 0 };
    } catch (err) {
      if (isNotFound(err)) return undefined;
      throw mapError('head', key, err);
    }
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (err) {
      throw mapError('delete', key, err);
    }
  }

  /**
   * S3 presigned PUTs cannot express a size range, so the limits are signed instead: the content type (and, when the
   * caller knows it, the exact length) must match the request or R2 rejects the upload. Length is capped at 25 MB.
   */
  async signPut(key: string, ttlSeconds: number, options: SignPutOptions = {}): Promise<{ url: string; expiresAt: Date }> {
    assertSafeKey(key);
    const { contentType, contentLength } = options;
    if (contentLength !== undefined && (!Number.isInteger(contentLength) || contentLength < 0 || contentLength > MAX_UPLOAD_BYTES)) {
      throw new StorageError('INVALID_REQUEST', `upload exceeds the ${MAX_UPLOAD_BYTES} byte limit`);
    }
    const ttl = Math.max(1, Math.min(Math.floor(ttlSeconds), MAX_PUT_TTL_SECONDS));
    const command = new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType, ContentLength: contentLength });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: ttl,
      // Header names listed here are part of the signature, so the browser must send them with the same values.
      signableHeaders: new Set([...(contentType ? ['content-type'] : []), ...(contentLength !== undefined ? ['content-length'] : [])]),
    });
    return { url, expiresAt: new Date(Date.now() + ttl * 1000) };
  }

  async signGet(key: string, ttlSeconds: number): Promise<string> {
    assertSafeKey(key);
    const ttl = Math.max(1, Math.min(Math.floor(ttlSeconds), MAX_GET_TTL_SECONDS));
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: ttl });
  }
}
