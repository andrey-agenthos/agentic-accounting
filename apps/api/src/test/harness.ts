import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { HTTPMethods } from 'fastify';
import { newId, schema } from '@sp/db';
import { startTestDatabase, type TestDatabase } from '@sp/db/testing';
import { createApp } from '../app';
import type { StripeClientLike } from '../billing/stripe-billing';
import { loadEnv } from '../env';
import { hashPassword } from '../platform/auth';
import { MemoryEmailTransport } from '../platform/email';

export const PASSWORD = 'correct horse battery staple';

export type Harness = Awaited<ReturnType<typeof startHarness>>;

export async function startHarness(opts: { env?: Record<string, string>; security?: NonNullable<Parameters<typeof createApp>[1]>['security']; logStream?: { write(msg: string): void }; stripeClient?: StripeClientLike } = {}) {
  const t: TestDatabase = await startTestDatabase();
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: t.urls.user,
    DATABASE_SYSTEM_URL: t.urls.system,
    AUTH_SECRET: 'test-secret-test-secret-test-secret-0123',
    API_BASE_URL: 'http://localhost:3000',
    WEB_ORIGINS: 'http://localhost:5173',
    LOG_LEVEL: 'silent',
    BILLING_WEBHOOK_SECRET: 'test-billing-webhook-secret',
    ...opts.env,
  });
  const mail = new MemoryEmailTransport();
  const app: NestFastifyApplication = await createApp(env, { email: mail, security: opts.security, logStream: opts.logStream, stripeClient: opts.stripeClient });
  await app.init();
  const fastify = app.getHttpAdapter().getInstance();
  await fastify.ready();

  const passwordHash = await hashPassword(PASSWORD);
  const makeUser = (email: string, name: string) =>
    t.db.runCrossFirm('test fixture', async (tx) => {
      const id = newId();
      await tx.insert(schema.user).values({ id, email, name, emailVerified: true });
      await tx.insert(schema.account).values({ id: newId(), accountId: id, providerId: 'credential', userId: id, password: passwordHash });
      return id;
    });

  const fixtures = {
    firm: (name: string) => t.db.runCrossFirm('test fixture', async (tx) => {
      const id = newId();
      await tx.insert(schema.firm).values({ id, name });
      return id;
    }),
    sp: (firmId: string, name: string) => t.db.runCrossFirm('test fixture', async (tx) => {
      const id = newId();
      await tx.insert(schema.sp).values({ id, firmId, name, ownerName: 'Owner' });
      return id;
    }),
    /** An active paid subscription: lifts the trial limit on the number of SPs. */
    subscribe: (firmId: string) => t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.subscription).values({
      firmId, status: 'active', method: 'CARD', interval: 'MONTH', trialEndsAt: new Date('2026-01-01'),
    })),
    member: async (firmId: string, email: string, role: 'OWNER' | 'ACCOUNTANT') => {
      const userId = await makeUser(email, email.split('@')[0]!);
      await t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.firmMember).values({ firmId, userId, role }));
      return userId;
    },
    assign: (firmId: string, spId: string, userId: string) =>
      t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.spAssignment).values({ firmId, spId, userId })),
    spUser: async (firmId: string, spId: string, email: string) => {
      const userId = await makeUser(email, email.split('@')[0]!);
      await t.db.runCrossFirm('test fixture', (tx) => tx.insert(schema.spUser).values({ firmId, spId, userId }));
      return userId;
    },
  };

  /** A browser-like client: keeps the session cookie between calls. */
  const client = (ip?: string) => {
    let cookie = '';
    const call = async (method: HTTPMethods, url: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await fastify.inject({
        method, url: `/api${url}`, ...(ip ? { remoteAddress: ip } : {}),
        headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
        ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
      });
      const set = res.headers['set-cookie'];
      if (set) cookie = (Array.isArray(set) ? set : [set]).map((c) => c.split(';')[0]).filter((c) => c && !c.endsWith('=')).join('; ');
      return { status: res.statusCode, body: res.body ? (JSON.parse(res.body) as any) : undefined, headers: res.headers };
    };
    return {
      call,
      signIn: (email: string) => call('POST', '/auth/sign-in', { email, password: PASSWORD }),
    };
  };

  return { t, app, fastify, env, fixtures, client, mail, stop: async () => { await app.close(); await t.stop(); } };
}
