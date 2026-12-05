import { NextResponse, type NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api-auth";
import { getAuthUrl } from "@/lib/google-calendar";
import {
  APP_STATE_TTL_MS,
  appStateSecret,
  hashVerifier,
  newVerifier,
  signAppState,
} from "@/lib/calendar-app-connect";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/calendar/connect/app
 *
 * Starts a Google Calendar connection from the phone. Answers
 * `{ url, state, verifier }`: the app opens `url` in an auth session, keeps
 * `state` and `verifier` in memory, and hands all three back to `./finish`
 * once Google returns. The verifier is never put in a URL. See
 * lib/calendar-app-connect.ts for the whole flow.
 *
 * A POST rather than a GET, so it is never followed as a link and never
 * cached.
 */
export async function POST(request: NextRequest) {
  const { userId } = await authenticateRequest(request);
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { origin } = new URL(request.url);
  const redirectUri = `${origin}/api/calendar/callback`;
  const verifier = newVerifier();

  try {
    const state = signAppState(
      {
        uid: userId,
        exp: Date.now() + APP_STATE_TTL_MS,
        vh: hashVerifier(verifier),
        ru: redirectUri,
      },
      appStateSecret()
    );
    const url = getAuthUrl(redirectUri, state);
    return NextResponse.json({ url, state, verifier });
  } catch (e) {
    const message = e instanceof Error ? e.message : "connect_failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
