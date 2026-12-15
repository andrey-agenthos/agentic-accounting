import {
  accessRequestsDecide,
  accessRequestsReviewPreview,
  accessRequestsSignupPreview,
  accessRequestsSubmit,
  platformPublicConfig,
  type AccessDecideInput,
  type AccessRequestInput,
} from '@sp/contracts';
import { api } from './client';

/** Access requests and the registration mode (business 27). Tokens travel in the POST body, never in the api URL. */
export const fetchPublicConfig = () => api.call(platformPublicConfig, {});
export const submitAccessRequest = (body: AccessRequestInput) =>
  api.call(accessRequestsSubmit, { body });
export const previewAccessReview = (token: string) =>
  api.call(accessRequestsReviewPreview, { body: { token } });
export const decideAccessRequest = (body: AccessDecideInput) =>
  api.call(accessRequestsDecide, { body });
export const previewAccessSignup = (token: string) =>
  api.call(accessRequestsSignupPreview, { body: { token } });

/** One fetch per page load: the mode does not change while the app is open. */
export const publicConfigQuery = {
  queryKey: ['public-config'],
  queryFn: fetchPublicConfig,
  staleTime: Infinity,
} as const;
