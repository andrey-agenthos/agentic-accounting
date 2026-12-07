import { createHmac, timingSafeEqual } from 'node:crypto';

const TOLERANCE_S = 5 * 60;

export type SvixHeaders = { id?: string | undefined; timestamp?: string | undefined; signature?: string | undefined };

/**
 * Verifies a Svix-signed webhook (what Resend uses): HMAC-SHA256 over `{id}.{timestamp}.{body}` with the base64 part of
 * the `whsec_` secret; `svix-signature` carries one or more space-separated `v1,<base64>` values. The timestamp must be
 * within five minutes so a captured request cannot be replayed later.
 */
export function verifySvix(secret: string, h: SvixHeaders, rawBody: string, nowMs = Date.now()): boolean {
  if (!h.id || !h.timestamp || !h.signature) return false;
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > TOLERANCE_S) return false;
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  const expected = createHmac('sha256', key).update(`${h.id}.${h.timestamp}.${rawBody}`).digest();
  return h.signature.split(' ').some((part) => {
    const [version, sig] = part.split(',');
    if (version !== 'v1' || !sig) return false;
    const given = Buffer.from(sig, 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Signs a payload the way Svix does (tests and local checks). */
export function signSvix(secret: string, id: string, timestamp: string, rawBody: string): string {
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64')}`;
}
