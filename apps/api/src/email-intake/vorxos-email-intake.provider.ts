import { Logger } from '@nestjs/common';
import { VorxosHttpError, type VorxosClient } from '../statements/adapters/vorxos/client';
import { FILES_GONE, type AliasAvailability, type EmailIntakeProvider, type ProvisionInboxResult, type ProvisionResult, type SenderRule } from './ports';

type Inbox = { id: string; address: string; group_id: string | null; senders: { id: string; kind: string; value: string }[] };
type Group = { id: string };
type Availability = { available: boolean; reason: 'INVALID' | 'RESERVED' | 'TAKEN' | null; suggestions?: string[] };

const enc = encodeURIComponent;
const suggestionsOf = (e: VorxosHttpError): string[] => {
  const s = e.details['suggestions'];
  return Array.isArray(s) ? s.filter((x): x is string => typeof x === 'string') : [];
};
const failure = (e: unknown): string => (e instanceof VorxosHttpError ? (e.reason ?? `HTTP_${e.status}`) : e instanceof Error ? e.message.slice(0, 200) : 'UNKNOWN');

/**
 * VorxOS email intake for the whole app (tech 12.2, VorxOS R25): one VorxOS account and API key, a client group per firm
 * (`external_ref` = firm id) and one group inbox per firm whose local part is the firm's alias (VorxOS "chosen address").
 * Creates carry `Idempotency-Key: app:{entity}:{id}` so a retry never makes a second group or inbox. The API key needs the
 * `JOBS_WRITE` (client groups) and `EMAIL_INTAKE_WRITE` scopes.
 */
export class VorxosEmailIntakeProvider implements EmailIntakeProvider {
  private readonly log = new Logger('VorxosEmailIntake');

  constructor(private readonly client: VorxosClient) {}

  async provisionInbox(input: { firmId: string; firmName: string; alias: string; groupId: string | null; inboxId: string | null }): Promise<ProvisionInboxResult> {
    try {
      const groupId = input.groupId ?? (await this.group(input.firmId, input.firmName)).id;
      let inbox: Inbox | null = null;
      if (input.inboxId) {
        inbox = await this.client.json<Inbox>('GET', `/v1/email-inboxes/${enc(input.inboxId)}`).catch((e: unknown) => {
          if (e instanceof VorxosHttpError && e.status === 404) return null; // deleted at VorxOS: make a new one below
          throw e;
        });
      }
      if (!inbox) {
        inbox = await this.client.json<Inbox>('POST', '/v1/email-inboxes', {
          group_id: groupId, local_part: input.alias, name_hint: input.alias, unknown_sender_policy: 'HOLD', senders: [],
        }, { 'Idempotency-Key': `app:email_intake:${input.firmId}:${input.alias}` });
      } else if (inbox.address.split('@')[0]?.toLowerCase() !== input.alias) {
        inbox = await this.client.json<Inbox>('POST', `/v1/email-inboxes/${enc(inbox.id)}/replace-address`, { local_part: input.alias });
      }
      return { ok: true, inbox: { groupId, inboxId: inbox.id, address: inbox.address.toLowerCase() } };
    } catch (e) {
      if (e instanceof VorxosHttpError && (e.reason === 'ADDRESS_TAKEN' || e.reason === 'LOCAL_PART_RESERVED')) {
        return { ok: false, error: e.reason, taken: { suggestions: suggestionsOf(e) } };
      }
      this.log.warn(`provisioning the inbox of firm ${input.firmId} failed: ${e instanceof Error ? e.message : String(e)}`);
      return { ok: false, error: failure(e) };
    }
  }

  /** The firm's group: found by `external_ref`, else created (idempotent on the firm id). */
  private async group(firmId: string, firmName: string): Promise<Group> {
    const found = await this.client.json<{ data: Group[] }>('GET', `/v1/client-groups?external_ref=${enc(firmId)}`);
    if (found?.data?.[0]) return found.data[0];
    return this.client.json<Group>('POST', '/v1/client-groups', { name: firmName.slice(0, 200), external_ref: firmId }, { 'Idempotency-Key': `app:firm:${firmId}` });
  }

  async checkAlias(alias: string): Promise<AliasAvailability | null> {
    try {
      const r = await this.client.json<Availability>('GET', `/v1/email-inboxes/address-availability?local_part=${enc(alias)}`);
      return { available: r.available, reason: r.reason, suggestions: r.suggestions ?? [] };
    } catch (e) {
      this.log.warn(`alias check failed: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  async decide(input: { firmId: string; vorxosMessageId: string; decision: 'APPROVE' | 'DECLINE' }): Promise<ProvisionResult> {
    const path = `/v1/email-messages/${enc(input.vorxosMessageId)}/${input.decision === 'APPROVE' ? 'import' : 'block'}`;
    try {
      await this.client.json('POST', path);
      return { ok: true };
    } catch (e) {
      // Already decided at VorxOS (a retry, or decided there). A decline is done either way; an approval only when VorxOS did
      // not throw the message away.
      if (e instanceof VorxosHttpError && e.reason === 'EMAIL_DECIDED') return input.decision === 'DECLINE' ? { ok: true } : this.approvedThere(input.vorxosMessageId);
      // Nothing left to delete.
      if (e instanceof VorxosHttpError && e.status === 404 && input.decision === 'DECLINE') return { ok: true };
      this.log.warn(`decision ${input.decision} on ${input.vorxosMessageId} failed: ${e instanceof Error ? e.message : String(e)}`);
      return { ok: false, error: failure(e) };
    }
  }

  private async approvedThere(vorxosMessageId: string): Promise<ProvisionResult> {
    try {
      const { status } = await this.client.json<{ status: string }>('GET', `/v1/email-messages/${enc(vorxosMessageId)}`);
      return status === 'DISCARDED' || status === 'REJECTED' ? { ok: false, error: FILES_GONE } : { ok: true };
    } catch (e) {
      return { ok: false, error: failure(e) };
    }
  }

  async setPaused(input: { firmId: string; inboxId: string | null; paused: boolean }): Promise<ProvisionResult> {
    if (!input.inboxId) return { ok: false, error: 'NOT_PROVISIONED' };
    try {
      await this.client.json('PATCH', `/v1/email-inboxes/${enc(input.inboxId)}`, { status: input.paused ? 'PAUSED' : 'ACTIVE' });
      return { ok: true };
    } catch (e) {
      this.log.warn(`pausing the inbox of firm ${input.firmId} failed: ${e instanceof Error ? e.message : String(e)}`);
      return { ok: false, error: failure(e) };
    }
  }

  async syncSender(input: { firmId: string; inboxId: string | null; action: 'ADD' | 'REMOVE'; rule: SenderRule }): Promise<ProvisionResult> {
    // VorxOS has no blocking rule (R25 V-9): the app keeps the block list itself.
    if (input.rule.kind === 'BLOCK') return { ok: true };
    if (!input.inboxId) return { ok: false, error: 'NOT_PROVISIONED' };
    const inbox = enc(input.inboxId);
    try {
      if (input.action === 'ADD') {
        await this.client.json('POST', `/v1/email-inboxes/${inbox}/senders`, { value: input.rule.value }).catch((e: unknown) => {
          if (e instanceof VorxosHttpError && e.reason === 'SENDER_EXISTS') return null;
          throw e;
        });
      } else {
        const current = await this.client.json<Inbox>('GET', `/v1/email-inboxes/${inbox}`);
        const match = current.senders.find((s) => s.kind === input.rule.kind && s.value === input.rule.value);
        if (match) await this.client.json('DELETE', `/v1/email-inboxes/${inbox}/senders/${enc(match.id)}`);
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: failure(e) };
    }
  }
}
