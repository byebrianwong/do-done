/**
 * Rewrites a system link before Expo Router navigates to it.
 *
 * Two kinds of link are rewritten:
 *
 * - `dodone://today` and `dodone://upcoming` set the Agenda tab's mode and go
 *   straight to the tab, rather than through a blank redirect screen. See
 *   `lib/agenda-link.ts`.
 * - `dodone://auth-callback` goes to `/`. It is the Google sign-in return, and
 *   `lib/google-sign-in.ts` reads it, not the router. On Android it also
 *   arrives as an ordinary deep link, and there is no route by that name.
 *
 * Everything else passes through unchanged, including the launch URL a plain
 * tap on the app icon produces.
 *
 * A notification tap does not come through here: it is an in-app
 * `router.push`, which still uses `app/today.tsx` and `app/upcoming.tsx`.
 */
import { agendaModeForSystemPath } from '@/lib/agenda-link';
import { isAuthCallbackPath } from '@/lib/auth-callback';
import { setAgendaMode } from '@/lib/view-mode';

export function redirectSystemPath({
  path,
}: {
  path: string;
  initial: boolean;
}): string {
  try {
    if (isAuthCallbackPath(path)) return '/';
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
