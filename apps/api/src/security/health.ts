import type { Database } from '@sp/db';
import type { FastifyInstance } from 'fastify';
import type { Env } from '../env';

const started = Date.now();
const PING_TIMEOUT_MS = 2000;

/**
 * Liveness (`/health`: the process answers) and readiness (`/ready`: the database does too). Railway's healthcheck uses
 * `/health`; a load balancer or the deploy gate that must not send traffic to a broken instance uses `/ready`.
 */
export function registerHealth(app: FastifyInstance, db: Pick<Database, 'ping'>, env: Pick<Env, 'APP_RELEASE'>): void {
  app.get('/health', async () => ({ status: 'ok', release: env.APP_RELEASE ?? 'dev', uptime_s: Math.round((Date.now() - started) / 1000) }));
  app.get('/ready', async (req, reply) => {
    try {
      await Promise.race([db.ping(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('database ping timed out')), PING_TIMEOUT_MS).unref())]);
      return { status: 'ready' };
    } catch (err) {
      req.log.warn({ err }, 'readiness check failed');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
}
