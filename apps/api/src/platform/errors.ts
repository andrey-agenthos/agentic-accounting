import { AppError, STATUS_OF, type ErrorEnvelope } from '@sp/contracts';
import type { FastifyError, FastifyInstance } from 'fastify';
import { z } from 'zod';

const KEY_SHAPE = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/i;

/** Zod messages in contracts are message keys; anything else falls back to the generic validation key. */
export function fieldErrorsOf(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.join('.') || '_';
    out[path] ??= KEY_SHAPE.test(issue.message) ? issue.message : 'errors.VALIDATION_FAILED';
  }
  return out;
}

export const envelope = (e: AppError, requestId: string): ErrorEnvelope => ({
  error: {
    code: e.code,
    message_key: `errors.${e.code}`,
    ...(e.params ? { params: e.params } : {}),
    ...(e.fieldErrors ? { field_errors: e.fieldErrors } : {}),
    request_id: requestId,
  },
});

/** The one place that turns a thrown error into the envelope (tech spec 02 §2.4). 5xx never leaks internals. */
export function installErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | AppError, req, reply) => {
    if (err instanceof AppError) return reply.status(err.status).send(envelope(err, req.id));
    if (err instanceof z.ZodError) {
      return reply.status(STATUS_OF.VALIDATION_FAILED).send(envelope(new AppError('VALIDATION_FAILED', undefined, fieldErrorsOf(err)), req.id));
    }
    const status = (err as FastifyError).statusCode;
    if (status && status >= 400 && status < 500) {
      const code = status === 429 ? 'RATE_LIMITED' : 'VALIDATION_FAILED';
      return reply.status(status).send(envelope(new AppError(code), req.id));
    }
    req.log.error({ err }, 'unhandled error');
    return reply.status(500).send(envelope(new AppError('INTERNAL'), req.id));
  });
  app.setNotFoundHandler((req, reply) => reply.status(404).send(envelope(new AppError('NOT_FOUND'), req.id)));
}
