import { hash, verify } from '@node-rs/argon2';
import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { schema, newId, type Database } from '@sp/db';
import type { Env } from '../env';

/** Argon2id, 64 MiB, 3 passes, 1 lane (tech spec 04 §4.4). `algorithm: 2` is Argon2id. */
const ARGON = { algorithm: 2, memoryCost: 65536, timeCost: 3, parallelism: 1 } as const;
export const hashPassword = (password: string) => hash(password, ARGON);

/**
 * Better Auth runs in-process behind our own operations; its HTTP routes are never mounted (tech spec 04 §4.1).
 * Users are created by seeds and invitations, never by self-registration.
 */
export function createAuth(db: Database, env: Env) {
  return betterAuth({
    database: drizzleAdapter(db.authDb(), {
      provider: 'pg',
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    // Bearer session tokens are how the read-only MCP endpoint authenticates (tech spec 04 §4.6).
    plugins: [bearer()],
    secret: env.AUTH_SECRET,
    baseURL: env.API_BASE_URL,
    trustedOrigins: env.WEB_ORIGINS,
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      password: { hash: hashPassword, verify: ({ hash: h, password }) => verify(h, password) },
    },
    // Idle timeout 12 h: the window slides while the user is active (tech spec 04 §4.4).
    session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 15 },
    advanced: {
      cookiePrefix: 'sp',
      useSecureCookies: env.NODE_ENV === 'production',
      database: { generateId: () => newId() },
    },
  });
}
export type AuthInstance = ReturnType<typeof createAuth>;
