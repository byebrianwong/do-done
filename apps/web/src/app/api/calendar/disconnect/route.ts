import { NextResponse, type NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api-auth";
import { stopChannel } from "@/lib/google-calendar";

/**
 * POST /api/calendar/disconnect
 *
 * Two callers, two answers. The web settings page posts a form and expects a
 * 303 back to /settings. The mobile app sends a Bearer token and expects JSON.
 */
export async function POST(request: NextRequest) {
  const fromApp = /^Bearer\s+/i.test(request.headers.get("authorization") ?? "");
  const { supabase, userId } = await authenticateRequest(request);

  if (!supabase || !userId) {
    if (fromApp) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", request.url), {
      status: 303,
    });
  }

  // Tear down the Google push channel before dropping our record of it.
  const { data: sync } = await supabase
    .from("calendar_sync")
    .select("google_refresh_token, watch_channel_id, watch_resource_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (sync?.watch_channel_id && sync?.watch_resource_id) {
    await stopChannel(
      sync.google_refresh_token,
      sync.watch_channel_id,
      sync.watch_resource_id
    );
  }

  const { error } = await supabase
    .from("calendar_sync")
    .delete()
    .eq("user_id", userId);

  if (fromApp) {
    return error
      ? NextResponse.json({ error: error.message }, { status: 500 })
      : NextResponse.json({ ok: true });
  }

  const { origin } = new URL(request.url);
  return NextResponse.redirect(`${origin}/settings?disconnected=1`, {
    status: 303,
  });
}
