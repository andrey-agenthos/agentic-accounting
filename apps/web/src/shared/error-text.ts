import { ApiError } from '@sp/api-client';
import type { MessageKey, MessageParams, TFunction } from '@sp/messages';

/** The user-facing text of any failure: the API's message key with its params (some messages carry numbers), else the generic one. */
export function errorText(t: TFunction, e: unknown): string {
  if (!(e instanceof ApiError)) return t('errors.INTERNAL');
  const params = Object.fromEntries(Object.entries(e.params ?? {}).filter(([, v]) => typeof v === 'string' || typeof v === 'number')) as MessageParams;
  return t(e.messageKey as MessageKey, params);
}
