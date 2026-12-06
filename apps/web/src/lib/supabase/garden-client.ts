import { GardenApi } from "@do-done/api-client";
import { createClientSupabase } from "./client";
import { demoGardenApi } from "@/lib/demo/api";
import { DEMO_USER_ID, isDemoMode } from "@/lib/demo/mode";

/**
 * The browser's GardenApi and the user id the garden is seeded from, or the
 * sandbox's on a `/demo` route. The id matters: the garden's randomness is
 * seeded by it, so it has to be the same id on every device.
 */
export async function getClientGarden(): Promise<{ api: GardenApi; userId: string | null }> {
  if (isDemoMode()) return { api: demoGardenApi, userId: DEMO_USER_ID };
  const supabase = createClientSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { api: new GardenApi(supabase, user?.id), userId: user?.id ?? null };
}
