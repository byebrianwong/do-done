/**
 * "Continue with Google" on the phone.
 *
 * 1. `signInWithOAuth` with `skipBrowserRedirect` returns Supabase's authorize
 *    URL instead of opening it. Because the client uses PKCE, this also stores
 *    a code verifier in AsyncStorage.
 * 2. `openAuthSessionAsync` opens that URL in a system browser sheet
 *    (ASWebAuthenticationSession on iOS, a Custom Tab on Android). Google asks
 *    for consent, then Supabase redirects to `dodone://auth-callback?code=…`.
 *    The sheet closes and resolves with that URL.
 * 3. `exchangeCodeForSession` swaps the code and the stored verifier for a
 *    session. The auth listener in `lib/auth-context.tsx` then swaps the login
 *    screen for the app.
 *
 * `expo-web-browser` is a native module. It has been in `package.json` since
 * the repo was created, so every build should have it, but it is still
 * required lazily and checked first: a missing native module throws at import,
 * which on the login screen would take the whole app down.
 */
import { requireOptionalNativeModule } from 'expo';
import { supabase } from './supabase';
import { AUTH_CALLBACK_URL, parseAuthCallback } from './auth-callback';

export type GoogleSignInResult =
  | { status: 'signed-in' }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/** False on a build without `expo-web-browser`; the button is hidden then. */
export function isGoogleSignInAvailable(): boolean {
  try {
    return requireOptionalNativeModule('ExpoWebBrowser') != null;
  } catch {
    return false;
  }
}

export async function signInWithGoogle(): Promise<GoogleSignInResult> {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: AUTH_CALLBACK_URL, skipBrowserRedirect: true },
  });
  if (error || !data?.url) {
    return {
      status: 'error',
      message: error?.message ?? 'Could not start Google sign-in.',
    };
  }

  const WebBrowser = require('expo-web-browser') as typeof import('expo-web-browser');
  const result = await WebBrowser.openAuthSessionAsync(data.url, AUTH_CALLBACK_URL);
  // `cancel` and `dismiss` both mean the user closed the sheet. Saying nothing
  // is right: they know they did.
  if (result.type !== 'success') return { status: 'cancelled' };

  return completeAuthCallback(result.url);
}

/**
 * Finishes a sign-in from the return URL. Also called with the launch URL, for
 * the case where Android killed the app while the browser was open and the
 * return started it again.
 */
export async function completeAuthCallback(url: string): Promise<GoogleSignInResult> {
  const callback = parseAuthCallback(url);
  switch (callback.kind) {
    case 'code': {
      const { error } = await supabase.auth.exchangeCodeForSession(callback.code);
      return error
        ? { status: 'error', message: error.message }
        : { status: 'signed-in' };
    }
    case 'tokens': {
      const { error } = await supabase.auth.setSession({
        access_token: callback.accessToken,
        refresh_token: callback.refreshToken,
      });
      return error
        ? { status: 'error', message: error.message }
        : { status: 'signed-in' };
    }
    case 'error':
      return { status: 'error', message: callback.message };
    case 'none':
      return {
        status: 'error',
        message: 'Google sign-in returned without a session. Try again.',
      };
  }
}
