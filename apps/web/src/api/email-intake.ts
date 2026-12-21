import { emailIntakeCheckAlias, emailIntakeGet, emailIntakeSetAlias, emailIntakeUpdate, emailSendersAdd, emailSendersRemove } from '@sp/contracts';
import type { z } from 'zod';
import type { EmailIntakeUpdateSchema, EmailSenderInputSchema } from '@sp/contracts';
import { api } from './client';

/** Email import setup (business 25.2, 25.3, 25.7). */
export const fetchEmailIntake = () => api.call(emailIntakeGet, {});
export const updateEmailIntake = (body: z.input<typeof EmailIntakeUpdateSchema>) => api.call(emailIntakeUpdate, { body });
export const setEmailAlias = (alias: string) => api.call(emailIntakeSetAlias, { body: { alias } });
/** Is the alias free, here and at VorxOS? Changes nothing. */
export const checkEmailAlias = (alias: string) => api.call(emailIntakeCheckAlias, { body: { alias } });
export const addEmailSender = (body: z.input<typeof EmailSenderInputSchema>) => api.call(emailSendersAdd, { body });
export const removeEmailSender = (id: string) => api.call(emailSendersRemove, { params: { id } });
