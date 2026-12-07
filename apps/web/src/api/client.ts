import { createApiClient } from '@sp/api-client';
import { queryClient } from '@/app/query-client';

/** One typed client for the whole app. A 401 anywhere re-checks the session, which drops the user to sign-in. */
export const api = createApiClient({
  baseUrl: '/api',
  onUnauthenticated: () => void queryClient.invalidateQueries({ queryKey: ['me'] }),
});
