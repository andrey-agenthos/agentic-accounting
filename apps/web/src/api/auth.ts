import { ApiError } from '@sp/api-client';
import { authMe, authSignIn, authSignOut, type Me } from '@sp/contracts';
import { api } from './client';

/** `null` when nobody is signed in. */
export async function fetchMe(): Promise<Me | null> {
  try {
    return await api.call(authMe, {});
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}
export const signIn = (email: string, password: string) => api.call(authSignIn, { body: { email, password } });
export const signOut = () => api.call(authSignOut, {});
