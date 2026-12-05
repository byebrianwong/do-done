/**
 * Rewrites a system link before Expo Router navigates to it.
 *
 * Two links are rewritten. The Agenda links: `dodone://today` and
 * `dodone://upcoming` set the Agenda tab's mode and go straight to the tab,
 * rather than through a blank redirect screen. See `lib/agenda-link.ts`.
 * And the Google Calendar connect return, which goes nowhere (see below).
 * Everything else passes through unchanged, including the launch URL a plain
 * tap on the app icon produces.
 *
 * A notification tap does not come through here: it is an in-app
 * `router.push`, which still uses `app/today.tsx` and `app/upcoming.tsx`.
 */
import { agendaModeForSystemPath } from '@/lib/agenda-link';
import { isCalendarReturnPath } from '@/lib/calendar-connect-return';
import { setAgendaMode } from '@/lib/view-mode';

export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string {
  try {
    // The Google Calendar connect flow returns on this URL. The auth session
    // that opened it already has the URL, so the router must not also
    // navigate to it: there is no such screen. On Android the OS also hands
    // the URL to the running app, which is the case this covers. An empty
    // string tells Expo Router to stay where it is; a cold start has no
    // "where it is", so it lands on the home tab.
    if (isCalendarReturnPath(path)) return initial ? '/' : '';
    const mode = agendaModeForSystemPath(path);
    if (!mode) return path;
    setAgendaMode(mode);
    return '/';
  } catch {
    // Expo Router crashes the app on a throw here. The redirect screens are
    // still there to handle the link the old way.
    return path;
  }
}
