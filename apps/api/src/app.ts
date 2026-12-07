import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import { AppModule } from './app.module';
import type { Env } from './env';
import type { StripeClientLike } from './billing/stripe-billing';
import type { EmailTransport } from './platform/email';
import { buildSecurity, installSecurityHooks, type SecurityServices } from './security/security';
import { loggerOptions, requestLogController } from './security/logger';

/** Builds the application (used by main.ts and by tests, which pass their own env). */
export async function createApp(env: Env, overrides: { email?: EmailTransport; stripeClient?: StripeClientLike; security?: Partial<Pick<SecurityServices, 'limiter' | 'captcha' | 'reporter'>>; logStream?: { write(msg: string): void } } = {}): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    logger: loggerOptions(env, overrides.logStream),
    logController: requestLogController(),
    genReqId: (req: { headers: Record<string, string | string[] | undefined> }) => (typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : randomUUID()),
    bodyLimit: 1_048_576,
    trustProxy: true,
  });
  const security = buildSecurity(env, overrides.security);
  installSecurityHooks(adapter.getInstance(), env, security);
  adapter.getInstance().addHook('onClose', async () => void (await security.redis?.quit().catch(() => undefined)));
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.forRoot(env, { email: overrides.email, security }), adapter, { logger: env.NODE_ENV === 'test' ? false : ['error', 'warn', 'log'] });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.forRoot(env, { email: overrides.email, security, stripeClient: overrides.stripeClient }), adapter, { logger: env.NODE_ENV === 'test' ? false : ['error', 'warn', 'log'] });
  app.enableShutdownHooks();
  return app;
}
