import { NextResponse, type NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api-auth";
import { exchangeCodeForTokens } from "@/lib/google-calendar";
import { saveCalendarConnection } from "@/lib/calendar-connection";
import {
  appStateSecret,
  verifierMatches,
  verifyAppState,
} from "@/lib/calendar-app-connect";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/calendar/connect/app/finish  { code, state, verifier }
 *
 * The second half of a phone-started connection. The code is exchanged only
 * when the state is genuine and unexpired, names the same user as the Bearer
 * token, and the verifier is the one the state was signed with. Each refusal
 * is a 400 with a short reason the app can show.
 */
export async function POST(request: NextRequest) {
  const { supabase, userId } = await authenticateRequest(request);
  if (!supabase || !userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const code = typeof body?.code === "string" ? body.code : null;
  const stateRaw = typeof body?.state === "string" ? body.state : null;
  const verifier = typeof body?.verifier === "string" ? body.verifier : null;
  if (!code || !stateRaw || !verifier) {
    return NextResponse.json({ error: "missing_fields" }, { status: 400 });
  }

  let state;
  try {
    state = verifyAppState(stateRaw, appStateSecret());
  } catch {
    state = null;
  }
  if (!state) {
    return NextResponse.json({ error: "invalid_state" }, { status: 400 });
  }
  if (state.uid !== userId) {
    return NextResponse.json({ error: "wrong_user" }, { status: 400 });
  }
  if (!verifierMatches(state, verifier)) {
    return NextResponse.json({ error: "invalid_verifier" }, { status: 400 });
  }

  try {
    // The exchange must repeat the redirect URI the authorization used, which
    // the state carries.
    const tokens = await exchangeCodeForTokens(code, state.ru);
    const saveError = await saveCalendarConnection(supabase, userId, tokens);
    if (saveError) {
      return NextResponse.json({ error: saveError }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "exchange_failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
