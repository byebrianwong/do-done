import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "@/lib/supabase/service";

/**
 * Store a freshly exchanged Google connection and queue the user's scheduled
 * tasks for a first push. Shared by the web callback and the phone's finish
 * route, so a calendar connected from either place behaves the same.
 *
 * `supabase` is a client scoped to the user (cookie or Bearer), so RLS covers
 * the upsert. Returns the upsert error message, or null on success.
 */
export async function saveCalendarConnection(
  supabase: SupabaseClient,
  userId: string,
  tokens: { access_token: string; refresh_token: string }
): Promise<string | null> {
  const { error: upsertError } = await supabase.from("calendar_sync").upsert(
    {
      user_id: userId,
      google_refresh_token: tokens.refresh_token,
      google_access_token: tokens.access_token,
      synced_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );
  if (upsertError) return upsertError.message;

  // Backfill: enqueue all of this user's existing scheduled tasks so they
  // appear in Google right away. The DB trigger only fires on future task
  // changes, so without this a freshly connected calendar would stay empty
  // until each task is next edited. Only a date is required (time/duration
  // optional). Best-effort; the worker and manual sync recover if it fails.
  // Uses the service role to write the RLS-protected outbox. Duplicate pending
  // upserts are harmless — the worker is idempotent.
  try {
    const service = createServiceSupabase();
    const { data: scheduledTasks } = await service
      .from("tasks")
      .select("id")
      // Deleted tasks are not re-pushed: they have no place on a calendar,
      // and the row is only still here so Undo can give it back.
      .is("deleted_at", null)
      .eq("user_id", userId)
      .not("scheduled_date", "is", null)
      .not("status", "in", "(done,cancelled)");
    if (scheduledTasks && scheduledTasks.length > 0) {
      await service.from("calendar_outbox").insert(
        scheduledTasks.map((t) => ({
          user_id: userId,
          task_id: t.id as string,
          op: "upsert",
        }))
      );
    }
  } catch {
    // best-effort backfill — non-fatal
  }
  return null;
}
