import {
  emailMessagesApproveAndAdd, emailMessagesApproveOnce, emailMessagesDecline, emailMessagesDeclineAndBlock, emailMessagesList, emailMessagesWaiting,
  type ApproveAndAddSchema, type EmailMessageRow, type ListInput, type ListOutput,
} from '@sp/contracts';
import type { z } from 'zod';
import { api } from './client';

/** Mail that arrived on the firm address and the held ones a person decides on (business 25.4). */
export const listEmailMessages = (body: ListInput): Promise<ListOutput<EmailMessageRow>> => api.call(emailMessagesList, { body });
export const fetchEmailMessagesWaiting = () => api.call(emailMessagesWaiting, {});
export const approveEmailMessage = (id: string) => api.call(emailMessagesApproveOnce, { params: { id } });
export const approveAndAddEmailMessage = (id: string, body: z.input<typeof ApproveAndAddSchema>) => api.call(emailMessagesApproveAndAdd, { params: { id }, body });
export const declineEmailMessage = (id: string) => api.call(emailMessagesDecline, { params: { id } });
export const declineAndBlockEmailMessage = (id: string) => api.call(emailMessagesDeclineAndBlock, { params: { id } });
