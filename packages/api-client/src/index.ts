import type { AnyOperation, ErrorCode, ErrorEnvelope, InferBodyInput, InferOutput, InferParams } from '@sp/contracts';

/** An error envelope from the API (tech spec 02 §2.4), as a throwable. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK',
    readonly messageKey: string,
    readonly params: Record<string, unknown> | undefined,
    readonly fieldErrors: Record<string, string> | undefined,
    readonly requestId: string | undefined,
  ) {
    super(code);
  }
}

type Args<Op> = (InferParams<Op> extends undefined ? { params?: undefined } : { params: InferParams<Op> }) &
  (InferBodyInput<Op> extends undefined ? { body?: undefined } : { body: InferBodyInput<Op> });

export type ApiClientOptions = {
  baseUrl: string;
  /** Called on 401 so the app can drop to the sign-in screen. */
  onUnauthenticated?: () => void;
  /** Sent as `x-firm-id` when the user works in one of several firms. */
  getFirmId?: () => string | undefined;
};

/**
 * Typed client over the operation registry: `client.call(customersList, { params, body })`. Path parameters are
 * filled from `params`, the body is JSON, and the output type comes from the operation's schema.
 */
export function createApiClient(opts: ApiClientOptions) {
  async function call<Op extends AnyOperation>(op: Op, args: Args<Op>): Promise<InferOutput<Op>> {
    const params = (args.params ?? {}) as Record<string, string>;
    const path = op.path.replace(/:(\w+)/g, (_, k: string) => encodeURIComponent(params[k] ?? ''));
    const firmId = opts.getFirmId?.();
    let res: Response;
    try {
      res = await fetch(`${opts.baseUrl}${path}`, {
        method: op.method,
        credentials: 'include',
        headers: { ...(args.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(firmId ? { 'x-firm-id': firmId } : {}) },
        ...(args.body !== undefined ? { body: JSON.stringify(args.body) } : {}),
      });
    } catch {
      throw new ApiError(0, 'NETWORK', 'errors.INTERNAL', undefined, undefined, undefined);
    }
    const text = await res.text();
    const json = text ? (JSON.parse(text) as unknown) : undefined;
    if (!res.ok) {
      const e = (json as ErrorEnvelope | undefined)?.error;
      if (res.status === 401) opts.onUnauthenticated?.();
      throw new ApiError(res.status, e?.code ?? 'INTERNAL', e?.message_key ?? 'errors.INTERNAL', e?.params, e?.field_errors, e?.request_id);
    }
    return json as InferOutput<Op>;
  }
  return { call };
}
export type ApiClient = ReturnType<typeof createApiClient>;
