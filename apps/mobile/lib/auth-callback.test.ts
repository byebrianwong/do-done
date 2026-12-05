import { describe, expect, it } from 'vitest';
import {
  AUTH_CALLBACK_URL,
  isAuthCallbackPath,
  parseAuthCallback,
} from './auth-callback';

describe('parseAuthCallback', () => {
  it('reads a PKCE code from the query', () => {
    expect(parseAuthCallback(`${AUTH_CALLBACK_URL}?code=abc-123`)).toEqual({
      kind: 'code',
      code: 'abc-123',
    });
  });

  it('reads implicit-flow tokens from the fragment', () => {
    expect(
      parseAuthCallback(
        `${AUTH_CALLBACK_URL}#access_token=at&expires_in=3600&refresh_token=rt&token_type=bearer`
      )
    ).toEqual({ kind: 'tokens', accessToken: 'at', refreshToken: 'rt' });
  });

  it('needs both tokens', () => {
    expect(parseAuthCallback(`${AUTH_CALLBACK_URL}#access_token=at`)).toEqual({
      kind: 'none',
    });
  });

  it('prefers error_description, decoded, over the error code', () => {
    expect(
      parseAuthCallback(
        `${AUTH_CALLBACK_URL}?error=access_denied&error_code=403&error_description=User+cancelled%20the%20login`
      )
    ).toEqual({ kind: 'error', message: 'User cancelled the login' });
  });

  it('falls back to the error code', () => {
    expect(parseAuthCallback(`${AUTH_CALLBACK_URL}#error=server_error`)).toEqual({
      kind: 'error',
      message: 'server_error',
    });
  });

  it('treats an error as an error even with a code beside it', () => {
    expect(
      parseAuthCallback(`${AUTH_CALLBACK_URL}?code=&error=bad_oauth_state`)
    ).toEqual({ kind: 'error', message: 'bad_oauth_state' });
  });

  it('reads an error from the fragment when the query has a code', () => {
    expect(
      parseAuthCallback(`${AUTH_CALLBACK_URL}?code=x#error_description=nope`)
    ).toEqual({ kind: 'error', message: 'nope' });
  });

  it('returns none for a bare return', () => {
    expect(parseAuthCallback(AUTH_CALLBACK_URL)).toEqual({ kind: 'none' });
    expect(parseAuthCallback(`${AUTH_CALLBACK_URL}?`)).toEqual({ kind: 'none' });
  });

  it('survives a malformed escape', () => {
    expect(parseAuthCallback(`${AUTH_CALLBACK_URL}?code=%E0%A4%A`)).toEqual({
      kind: 'code',
      code: '%E0%A4%A',
    });
  });
});

describe('isAuthCallbackPath', () => {
  it.each([
    'dodone://auth-callback',
    'dodone://auth-callback?code=abc',
    'dodone://auth-callback#access_token=a&refresh_token=b',
    'dodone:///auth-callback?code=abc',
    '/auth-callback?code=abc',
    'auth-callback',
    'DoDone://Auth-Callback/',
  ])('matches %s', (path) => {
    expect(isAuthCallbackPath(path)).toBe(true);
  });

  it.each([
    'dodone://today',
    'dodone://auth-callback-other',
    '/',
    'https://dodone.byebrianwong.com/auth-callback',
    'https://dodone.byebrianwong.com/auth/callback?code=x',
  ])('does not match %s', (path) => {
    expect(isAuthCallbackPath(path)).toBe(false);
  });
});
