import { ACCESS_REQUEST_STATUSES, AppError, type AccessRequestStatus } from '@sp/contracts';
import { Database } from '@sp/db';
import { AccessRequestsService } from '../access-requests/access-requests.service';
import { isAddressSuppressed } from '../email/suppression';
import { loadEnv } from '../env';
import {
  LogEmailTransport,
  ResendEmailTransport,
  SuppressionAwareTransport,
  type EmailTransport,
} from '../platform/email';
import { buildSecurity } from '../security/security';

/**
 * The operator's command-line fallback for access requests (business R-27.19, R-27.27; tech spec 15 §15.9).
 * It holds no rules: every command calls the same service method as the review page.
 *
 *   access:list [status]   access:approve <email>   access:decline <email>   access:delete <email>
 */
const [command, arg] = process.argv.slice(2);
const env = loadEnv(process.env);
if (!env.DATABASE_SYSTEM_URL)
  throw new Error('DATABASE_SYSTEM_URL is required (the app_system role)');
const db = new Database({
  url: env.DATABASE_SYSTEM_URL,
  systemUrl: env.DATABASE_SYSTEM_URL,
  max: 2,
});
const email: EmailTransport =
  env.EMAIL_DRIVER === 'resend' && env.RESEND_API_KEY
    ? new SuppressionAwareTransport(
        new ResendEmailTransport(
          env.RESEND_API_KEY,
          env.EMAIL_FROM,
          env.RESEND_API_URL ? { baseUrl: env.RESEND_API_URL } : {},
        ),
        (a) => isAddressSuppressed(db, a),
      )
    : new LogEmailTransport();
// No rate limits and no shared Redis: the operator runs these by hand.
const security = buildSecurity({ ...env, RATE_LIMIT: 'off', REDIS_URL: undefined });
const service = new AccessRequestsService(env, email, security);

const requireEmail = (): string => {
  if (!arg?.includes('@')) throw new Error(`Usage: access:${command} <email>`);
  return arg.trim().toLowerCase();
};

try {
  switch (command) {
    case 'list': {
      if (arg && !ACCESS_REQUEST_STATUSES.includes(arg.toUpperCase() as AccessRequestStatus))
        throw new Error(`Status is one of ${ACCESS_REQUEST_STATUSES.join(', ')}`);
      const rows = await service.list(
        db,
        arg ? (arg.toUpperCase() as AccessRequestStatus) : undefined,
      );
      console.table(
        rows.map((r) => ({
          id: r.id,
          status: r.status,
          created: r.createdAt.toISOString().slice(0, 16).replace('T', ' '),
          name: `${r.firstName} ${r.lastName}`,
          firm: r.firmName,
          email: r.email,
          phone: r.phone,
        })),
      );
      break;
    }
    case 'approve':
      console.log(`Approved. Sign-up link:\n${await service.approveByEmail(db, requireEmail())}`);
      break;
    case 'decline':
      await service.declineByEmail(db, requireEmail());
      console.log('Declined. Nothing was sent to the requester.');
      break;
    case 'delete':
      console.log(`Deleted ${await service.deleteByEmail(db, requireEmail())} request(s).`);
      break;
    default:
      throw new Error(
        'Commands: list [status] | approve <email> | decline <email> | delete <email>',
      );
  }
} catch (err) {
  const reason =
    err instanceof AppError
      ? err.code === 'NOT_FOUND'
        ? 'No matching request for this address.'
        : `Not allowed in the current state (${err.code}).`
      : err instanceof Error
        ? err.message
        : String(err);
  console.error(reason);
  process.exitCode = 1;
} finally {
  await db.close();
  security.redis?.disconnect();
}
