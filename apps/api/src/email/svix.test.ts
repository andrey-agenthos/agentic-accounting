import { describe, expect, it } from 'vitest';
import { signSvix, verifySvix } from './svix';

const secret = `whsec_${Buffer.from('super-secret-key-for-tests').toString('base64')}`;
const now = 1_800_000_000_000;
const ts = String(now / 1000);

describe('verifySvix', () => {
  const body = '{"type":"email.bounced"}';
  const sig = signSvix(secret, 'msg_1', ts, body);
  it('accepts a good signature, also among several', () => {
    expect(verifySvix(secret, { id: 'msg_1', timestamp: ts, signature: sig }, body, now)).toBe(true);
    expect(verifySvix(secret, { id: 'msg_1', timestamp: ts, signature: `v1,AAAA ${sig}` }, body, now)).toBe(true);
  });
  it('rejects a changed body, id, secret, missing headers and old or future timestamps', () => {
    expect(verifySvix(secret, { id: 'msg_1', timestamp: ts, signature: sig }, body + ' ', now)).toBe(false);
    expect(verifySvix(secret, { id: 'msg_2', timestamp: ts, signature: sig }, body, now)).toBe(false);
    expect(verifySvix('whsec_b3RoZXI=', { id: 'msg_1', timestamp: ts, signature: sig }, body, now)).toBe(false);
    expect(verifySvix(secret, { id: 'msg_1', timestamp: ts }, body, now)).toBe(false);
    expect(verifySvix(secret, { id: 'msg_1', timestamp: ts, signature: sig }, body, now + 6 * 60_000)).toBe(false);
    expect(verifySvix(secret, { id: 'msg_1', timestamp: ts, signature: sig }, body, now - 6 * 60_000)).toBe(false);
    expect(verifySvix(secret, { id: 'msg_1', timestamp: ts, signature: sig.replace('v1', 'v2') }, body, now)).toBe(false);
  });
});
