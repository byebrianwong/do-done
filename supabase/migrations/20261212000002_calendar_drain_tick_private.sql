-- Stop clients calling calendar_drain_tick().
--
-- It is SECURITY DEFINER and lives in `public`, so anyone with the publishable
-- key could call it through /rest/v1/rpc. It only asks the calendar worker to
-- run when there is work waiting, so no data was exposed. Nothing but pg_cron
-- needs to call it.
--
-- The grants come from Supabase's default privileges, which name `anon` and
-- `authenticated` directly, so revoking from `public` alone would not remove
-- them.
--
-- The `do-done-calendar-drain` cron job still works. It runs as `postgres`,
-- which owns the function, and an owner keeps EXECUTE.
--
-- NUMBERING. Past every version in the ledger at the time of writing
-- (20261207000001). 20261212000001 was already taken by another branch.
-- Re-check `supabase migration list --linked` at merge time.

revoke execute on function calendar_drain_tick() from public, anon, authenticated;
