import { actionItemsList, actionItemsSummary, type ActionItemsListInput } from '@sp/contracts';
import { api } from './client';

/** "Čeka vas": everything waiting for a person, computed by the API from its sources (business 6.3). */
export const fetchActionItemsSummary = () => api.call(actionItemsSummary, {});
export const listActionItems = (body: ActionItemsListInput) => api.call(actionItemsList, { body });
