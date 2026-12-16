import { hash, verify } from '@node-rs/argon2';
import { betterAuth } from 'better-auth';
import { emailOTP } from 'better-auth/plugins';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { schema, newId, type Database } from '@sp/db';
import type { Env } from '../env';

/** Argon2id, 64 MiB, 3 passes, 1 lane (tech spec 04 §4.4). `algorithm: 2` is Argon2id. */
const ARGON = { algorithm: 2, memoryCost: 65536, timeCost: 3, parallelism: 1 } as const;
export const hashPassword = (password: string) => hash(password, ARGON);

/** The code email (business 05 §5.1.2) is sent by our own operations so a delivery failure reaches the user; the plugin only stores and checks codes. */
export const OTP_EXPIRES_SECONDS = 600;
export const OTP_ALLOWED_ATTEMPTS = 5;

/**
 * Better Auth runs in-process behind our own operations; its HTTP routes are never mounted (tech spec 04 §4.1).
 * Users are created by seeds, invitations and our own `auth.sign_up` operation (tech spec 04 §4.8), never by Better Auth's routes.
 */
export function createAuth(db: Database, env: Env) {
  return betterAuth({
    database: drizzleAdapter(db.authDb(), {
      provider: 'pg',
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    // No bearer plugin: a session is a cookie only. The MCP endpoint takes its own OAuth access tokens (tech spec 04 §4.6).
    plugins: [
      // 6-digit email verification code, hashed at rest, 10 minutes, 5 attempts (tech spec 04 §4.8). Sending goes through
      // `createVerificationOTP` + our transport, never through this callback.
      emailOTP({
        otpLength: 6, expiresIn: OTP_EXPIRES_SECONDS, allowedAttempts: OTP_ALLOWED_ATTEMPTS, storeOTP: 'hashed', overrideDefaultEmailVerification: true,
        sendVerificationOTP: async () => { throw new Error('verification codes are sent by the registration service'); },
      }),
    ],
    emailVerification: { autoSignInAfterVerification: true },
    secret: env.AUTH_SECRET,
    baseURL: env.API_BASE_URL,
    trustedOrigins: env.WEB_ORIGINS,
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: true,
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
