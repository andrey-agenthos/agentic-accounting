import { describe, expect, it } from 'vitest';
import { VorxosHttpError, type VorxosClient } from '../statements/adapters/vorxos/client';
import { VorxosEmailIntakeProvider } from './vorxos-email-intake.provider';

/** A decision on mail VorxOS already dealt with, or no longer has (tech 12.5). */
const provider = (answer: { post: Error | null; status?: string }) => {
  const calls: string[] = [];
  const json = async (method: string, path: string) => {
    calls.push(`${method} ${path}`);
    if (method === 'POST' && answer.post) throw answer.post;
    return { status: answer.status };
  };
  return { calls, p: new VorxosEmailIntakeProvider({ json } as unknown as VorxosClient) };
};
const decided = new VorxosHttpError(409, 'decided', { error: { details: { reason: 'EMAIL_DECIDED' } } });
const input = { firmId: 'f', vorxosMessageId: 'm1' };

describe('VorxosEmailIntakeProvider.decide', () => {
  it('approves and declines through the message endpoints', async () => {
    const { calls, p } = provider({ post: null });
    expect(await p.decide({ ...input, decision: 'APPROVE' })).toEqual({ ok: true });
    expect(await p.decide({ ...input, decision: 'DECLINE' })).toEqual({ ok: true });
    expect(calls).toEqual(['POST /v1/email-messages/m1/import', 'POST /v1/email-messages/m1/block']);
  });

  it('does not call an approval done when VorxOS threw the message away', async () => {
    for (const status of ['DISCARDED', 'REJECTED']) expect(await provider({ post: decided, status }).p.decide({ ...input, decision: 'APPROVE' })).toEqual({ ok: false, error: 'FILES_GONE' });
    for (const status of ['APPROVED', 'IMPORTED']) expect(await provider({ post: decided, status }).p.decide({ ...input, decision: 'APPROVE' })).toEqual({ ok: true });
  });

  it('counts a decline as done when there is nothing left to delete', async () => {
    expect(await provider({ post: decided }).p.decide({ ...input, decision: 'DECLINE' })).toEqual({ ok: true });
    expect(await provider({ post: new VorxosHttpError(404, 'gone') }).p.decide({ ...input, decision: 'DECLINE' })).toEqual({ ok: true });
    expect((await provider({ post: new VorxosHttpError(404, 'gone') }).p.decide({ ...input, decision: 'APPROVE' })).ok).toBe(false);
    expect((await provider({ post: new VorxosHttpError(500, 'down') }).p.decide({ ...input, decision: 'DECLINE' })).ok).toBe(false);
  });
});
