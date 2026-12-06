import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The days a user has worked: the record the garden grows from.
 *
 * `garden_days` is written only by a database trigger when a task is finished
 * (see `20261206000001_garden_days.sql`), so this class only reads. One row
 * per day, so a year of use is 365 short rows and one query covers it.
 */
export class GardenApi {
  constructor(
    private supabase: SupabaseClient,
    private userId?: string
  ) {}

  /** Every day worked, oldest first, as YYYY-MM-DD. */
  async days(): Promise<{ data: string[]; error: Error | null }> {
    const page = (from: number, to: number) => {
      let query = this.supabase.from("garden_days").select("day").order("day", { ascending: true });
      if (this.userId) query = query.eq("user_id", this.userId);
      return query.range(from, to);
    };
    // PostgREST caps a response at 1000 rows by default. Page past it so a
    // garden older than about three years still gets every day.
    const out: string[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await page(from, from + PAGE - 1);
      if (error) return { data: out, error: error as Error };
      const rows = (data ?? []) as Array<{ day: string }>;
      for (const r of rows) out.push(r.day);
      if (rows.length < PAGE) break;
    }
    return { data: out, error: null };
  }
}
