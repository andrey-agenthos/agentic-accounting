import { Redis, type RedisOptions } from 'ioredis';

/**
 * One place that builds Redis connections. `blocking: true` is for BullMQ, which needs `maxRetriesPerRequest: null`;
 * everything else fails a command fast when Redis is down instead of queueing it forever.
 */
export function createRedis(url: string, opts: { blocking?: boolean; name?: string } = {}): Redis {
  const options: RedisOptions = {
    maxRetriesPerRequest: opts.blocking ? null : 2,
    enableReadyCheck: true,
    ...(opts.name ? { connectionName: opts.name } : {}),
  };
  return new Redis(url, options);
}
