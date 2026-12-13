/**
 * Google Calendar writes from the phone: connect, choose the sync calendar,
 * sync now, disconnect, and "Find a time".
 *
 * All of these go through the web app, for the reason in
 * `calendar-queries.ts`: Google needs the refresh token and the client secret,
 * which never leave the server. Each call sends the Supabase access token as a
 * Bearer header, and each route it reaches is in `PUBLIC_PATHS` on the web side
 * so the auth proxy does not answer it with the login page.
 */
import { queryClient } from './query-client';
import { accountStore } from './account-store';
import { supabase } from './supabase';
import { calendarKeys, webAppBase } from './calendar-queries';
import {
  CALENDAR_RETURN_URL,
  connectErrorMessage,
  readConnectReturn,
} from './calendar-connect-return';
import { parseSuggestions, type SlotSuggestions } from './find-a-time';

/** A failed call, with a message fit to show. */
export class CalendarActionError extends Error {
  constructor(
    message: string,
    readonly code?: string
  ) {
    super(message);
    this.name = 'CalendarActionError';
  }
}

async function bearer(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    // Signed in with an expired token and no network. See lib/account.ts.
    throw new CalendarActionError(
      accountStore.current().session ? 'No connection. Try again.' : 'You are signed out.'
    );
  }
  return token;
}

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const token = await bearer();
  let res: Response;
  try {
    res = await fetch(`${webAppBase()}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CalendarActionError('No connection. Try again.');
  }
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | null;
  if (!res.ok || !data) {
    const code = data?.error;
    throw new CalendarActionError(
      code ? `Failed: ${code}` : `Failed (${res.status})`,
      code
    );
  }
  return data;
}

function invalidateCalendar() {
  void queryClient.invalidateQueries({ queryKey: calendarKeys.all });
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  errors: string[];
}

/** "Sync now": push scheduled tasks to Google and pull its changes back. */
export async function syncCalendarNow(): Promise<SyncResult> {
  try {
    const res = await postJson<Partial<SyncResult>>('/api/calendar/sync');
    return {
      pushed: res.pushed ?? 0,
      pulled: res.pulled ?? 0,
      errors: Array.isArray(res.errors) ? res.errors : [],
    };
  } finally {
    invalidateCalendar();
  }
}

/**
 * Change the calendar synced tasks are written to. The server unlinks every
 * task's event and re-pushes them onto the new calendar; events already on the
 * old one stay where they are.
 */
export async function selectSyncCalendar(
  calendarId: string,
  calendarSummary: string | null
): Promise<void> {
  try {
    await postJson('/api/calendar/select', {
      calendar_id: calendarId,
      calendar_summary: calendarSummary,
    });
  } finally {
    invalidateCalendar();
  }
}

export async function disconnectCalendar(): Promise<void> {
  try {
    await postJson('/api/calendar/disconnect');
  } finally {
    invalidateCalendar();
  }
}

/** Free slots for a task, from the web app's "Find a time". */
export async function suggestSlots(
  taskId: string,
  durationMinutes: number | null
): Promise<SlotSuggestions> {
  const body = await postJson<unknown>('/api/calendar/suggest-slots', {
    task_id: taskId,
    // The editor may hold an estimate it has not saved yet; the server would
    // otherwise read the stored one.
    ...(durationMinutes ? { duration_minutes: durationMinutes } : {}),
  });
  return parseSuggestions(body, durationMinutes ?? 30);
}

export type ConnectOutcome =
  | { kind: 'connected' }
  /** The user closed the browser or pressed Cancel at Google. */
  | { kind: 'cancelled' }
  | { kind: 'failed'; message: string };

type WebBrowserModule = typeof import('expo-web-browser');

/**
 * Connect Google Calendar from the phone. See `lib/calendar-app-connect.ts` in
 * the web app for the whole flow; in short:
 *
 * 1. The web app signs a short-lived state for this user and returns the
 *    Google URL, that state, and a verifier.
 * 2. The URL opens in an auth session. Google redirects to the web callback,
 *    which redirects to `dodone://calendar/connected` with the code.
 * 3. The code, the state and the verifier go back to the web app, which
 *    exchanges the code and stores the connection.
 *
 * `expo-web-browser` has been in the native build since the app was
 * scaffolded, so this needs no new build. It is required here, not imported at
 * the top, so the screens that import this module for other calls do not load
 * it.
 */
export async function connectGoogleCalendar(): Promise<ConnectOutcome> {
  let start: { url: string; state: string; verifier: string };
  try {
    start = await postJson('/api/calendar/connect/app');
  } catch (e) {
    return {
      kind: 'failed',
      message: e instanceof Error ? e.message : connectErrorMessage(''),
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const WebBrowser = require('expo-web-browser') as WebBrowserModule;
  let result: Awaited<ReturnType<WebBrowserModule['openAuthSessionAsync']>>;
  try {
    result = await WebBrowser.openAuthSessionAsync(
      start.url,
      CALENDAR_RETURN_URL
    );
  } catch {
    return { kind: 'failed', message: connectErrorMessage('') };
  }
  if (result.type !== 'success') return { kind: 'cancelled' };

  const ret = readConnectReturn(result.url, start.state);
  if (ret.kind === 'error') {
    return ret.error === 'access_denied'
      ? { kind: 'cancelled' }
      : { kind: 'failed', message: connectErrorMessage(ret.error) };
  }
  if (ret.kind !== 'code') {
    return { kind: 'failed', message: connectErrorMessage('mismatch') };
  }

  try {
    await postJson('/api/calendar/connect/app/finish', {
      code: ret.code,
      state: start.state,
      verifier: start.verifier,
    });
  } catch (e) {
    const code = e instanceof CalendarActionError ? e.code : undefined;
    return { kind: 'failed', message: connectErrorMessage(code ?? '') };
  } finally {
    invalidateCalendar();
  }
  return { kind: 'connected' };
}
