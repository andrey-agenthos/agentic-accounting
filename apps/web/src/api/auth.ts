import { ApiError } from '@sp/api-client';
import {
  authChangeEmail, authMe, authResendCode, authSignIn, authSignOut, authSignUp, authUsernameAvailable, authVerifyEmail, firmCreate, firmFinishOnboarding,
  type FirmCreateInput, type Me, type SignUpInput,
} from '@sp/contracts';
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

export const signUp = (body: SignUpInput) => api.call(authSignUp, { body });
export const verifyEmail = (email: string, code: string) => api.call(authVerifyEmail, { body: { email, code } });
export const resendCode = (email: string) => api.call(authResendCode, { body: { email } });
export const changeSignUpEmail = (email: string, password: string, newEmail: string) => api.call(authChangeEmail, { body: { email, password, new_email: newEmail } });
export const usernameAvailable = (username: string) => api.call(authUsernameAvailable, { params: { username } });
export const createFirm = (body: FirmCreateInput) => api.call(firmCreate, { body });
export const finishOnboarding = () => api.call(firmFinishOnboarding, {});
