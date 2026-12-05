import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";
import { exchangeCodeForTokens } from "@/lib/google-calendar";
import { saveCalendarConnection } from "@/lib/calendar-connection";
import {
  appReturnUrl,
  appStateSecret,
  isAppState,
  verifyAppState,
} from "@/lib/calendar-app-connect";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  const state = searchParams.get("state");

  // A flow started from the phone. The in-app browser has no DoDone session,
  // so the code goes back to the app, which finishes the exchange with its own
  // Bearer token. See lib/calendar-app-connect.ts. The target is a constant;
  // nothing in the request decides where the browser goes.
  if (isAppState(state)) {
    let valid = false;
    try {
      valid = verifyAppState(state, appStateSecret()) !== null;
    } catch {
      valid = false;
    }
    if (!valid) {
      return NextResponse.redirect(appReturnUrl({ error: "invalid_state" }));
    }
    if (error || !code) {
      return NextResponse.redirect(appReturnUrl({ error: error ?? "no_code" }));
    }
    return NextResponse.redirect(appReturnUrl({ code, state }));
  }

  if (error || !code) {
    return NextResponse.redirect(
      `${origin}/settings?error=${encodeURIComponent(error ?? "no_code")}`
    );
  }

  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(`${origin}/login`);
  }

  try {
    const tokens = await exchangeCodeForTokens(
      code,
      `${origin}/api/calendar/callback`
    );

    const saveError = await saveCalendarConnection(supabase, user.id, tokens);
    if (saveError) {
      return NextResponse.redirect(
        `${origin}/settings?error=${encodeURIComponent(saveError)}`
      );
    }

    return NextResponse.redirect(`${origin}/settings?connected=1`);
  } catch (e) {
    const message = e instanceof Error ? e.message : "exchange_failed";
    return NextResponse.redirect(
      `${origin}/settings?error=${encodeURIComponent(message)}`
    );
  }
}
