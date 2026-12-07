import { AppError } from '@sp/contracts';
import type { Env } from '../env';
import type { RateLimiter } from './rate-limiter';

/** Verifies a captcha token. Behind a port so tests and local runs need no Cloudflare account (tech spec 01 §1.3). */
export interface CaptchaVerifier {
  readonly enabled: boolean;
  verify(token: string, ip?: string): Promise<boolean>;
}

/** Captcha switched off: nothing is ever demanded. */
export class DisabledCaptcha implements CaptchaVerifier {
  readonly enabled = false;
  async verify(): Promise<boolean> {
    return true;
  }
}

/** Test and local stand-in: the token `pass` succeeds, anything else fails. */
export class StubCaptcha implements CaptchaVerifier {
  readonly enabled = true;
  async verify(token: string): Promise<boolean> {
    return token === 'pass';
  }
}

/** Cloudflare Turnstile siteverify. A network error counts as a failed check (fail closed). */
export class TurnstileCaptcha implements CaptchaVerifier {
  readonly enabled = true;
  constructor(
    private readonly secret: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async verify(token: string, ip?: string): Promise<boolean> {
    try {
      const body = new URLSearchParams({ secret: this.secret, response: token });
      if (ip) body.set('remoteip', ip);
      const res = await this.fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST', body, signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return false;
      return ((await res.json()) as { success?: boolean }).success === true;
    } catch {
      return false;
    }
  }
}

export function createCaptcha(env: Env): CaptchaVerifier {
  if (env.CAPTCHA_DRIVER === 'turnstile') return new TurnstileCaptcha(env.TURNSTILE_SECRET_KEY!);
  if (env.CAPTCHA_DRIVER === 'stub') return new StubCaptcha();
  return new DisabledCaptcha();
}

const FAILURE_WINDOW_MS = 15 * 60_000;

/**
 * Decides when a captcha is demanded and checks it. `always` protects sign-up, reset and resend; `afterFailures`
 * protects sign-in once an account or an IP has failed `CAPTCHA_AFTER_FAILURES` times in 15 minutes.
 * It keeps its own failure counters, so it works whether or not rate limiting is on.
 */
export class CaptchaGate {
  constructor(
    private readonly captcha: CaptchaVerifier,
    private readonly failures: RateLimiter,
    private readonly afterFailures: number,
  ) {}

  private keys(identifier: string, ip: string | undefined): string[] {
    return [`fail:id:${identifier.toLowerCase()}`, ...(ip ? [`fail:ip:${ip}`] : [])];
  }

  /** Throws CAPTCHA_REQUIRED / CAPTCHA_FAILED when the check is due and not passed. */
  async check(mode: 'always' | { afterFailures: { identifier: string } }, token: string | undefined, ip?: string): Promise<void> {
    if (!this.captcha.enabled) return;
    if (mode !== 'always') {
      const counts = await Promise.all(this.keys(mode.afterFailures.identifier, ip).map((k) => this.failures.count(k)));
      const due = counts.some((c) => c >= this.afterFailures);
      if (!due) return;
    }
    if (!token) throw new AppError('CAPTCHA_REQUIRED');
    if (!(await this.captcha.verify(token, ip))) throw new AppError('CAPTCHA_FAILED');
  }

  async recordFailure(identifier: string, ip?: string): Promise<void> {
    await Promise.all(this.keys(identifier, ip).map((k) => this.failures.hit(k, Number.MAX_SAFE_INTEGER, FAILURE_WINDOW_MS)));
  }

  async recordSuccess(identifier: string, ip?: string): Promise<void> {
    await Promise.all(this.keys(identifier, ip).map((k) => this.failures.reset(k)));
  }
}
