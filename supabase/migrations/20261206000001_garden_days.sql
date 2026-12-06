-- Days worked: the record the garden grows from.
--
-- A day worked is a local day on which the user finished at least one task.
-- The garden grows one step per day worked and must never shrink, so this
-- table only ever gains rows.
--
-- Why a table and not a query over tasks.completed_at: deleting a finished
-- task soft-deletes it, and purgeDeleted() destroys it an hour later. A
-- garden computed from tasks would lose a day every time someone tidied up a
-- finished task. Un-completing a task also clears completed_at. Neither should
-- take a day away, so the day is recorded here the moment it is earned.
--
-- The trigger, not TasksApi, does the recording. That covers every write path
-- at once: web, mobile, MCP, and the Wear app, which writes to Supabase
-- directly when the phone is out of range.
--
-- The day is bucketed in user_preferences.timezone, the zone digests,
-- reminders and MCP already use. The completion streak buckets by device
-- time instead, so the two can disagree by a day while someone travels. That
-- is accepted: the garden has to agree across devices, and the device clock
-- cannot do that.
--
-- NUMBERING. Past every version in the ledger at the time of writing
-- (20261121000001). Re-check `supabase migration list --linked` at merge time.

create table if not exists garden_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  first_at timestamptz not null default now(),
  primary key (user_id, day)
);

comment on table garden_days is
  'One row per local day on which the user finished a task. Written only by the tasks_record_garden_day trigger and the backfill below. Rows are never deleted, so the garden never shrinks.';

alter table garden_days enable row level security;

-- Read your own days. No insert, update or delete policy: only the trigger
-- (SECURITY DEFINER) writes, so a client cannot invent days.
drop policy if exists garden_days_select on garden_days;
create policy garden_days_select on garden_days
  for select using (user_id = auth.uid());

-- The day a timestamp falls on in the user's zone. A zone name Postgres does
-- not know falls back to UTC rather than raising: this runs inside a task
-- write, and a bad preference must never stop someone finishing a task.
create or replace function garden_local_day(p_user uuid, p_at timestamptz)
returns date
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  tz text;
begin
  select timezone into tz from user_preferences where user_id = p_user;
  begin
    return (p_at at time zone coalesce(tz, 'UTC'))::date;
  exception when others then
    return (p_at at time zone 'UTC')::date;
  end;
end;
$$;

comment on function garden_local_day(uuid, timestamptz) is
  'The local date of a timestamp in the user''s stored timezone, falling back to UTC for an unknown zone. Used by the garden-day trigger and backfill.';

create or replace function task_record_garden_day()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.completed_at is null
     or new.is_list_item
     or new.deleted_at is not null then
    return new;
  end if;
  -- Only a newly set completion. An update that leaves completed_at alone
  -- (a rename of a finished task) has nothing new to record.
  if tg_op = 'UPDATE' and old.completed_at is not distinct from new.completed_at then
    return new;
  end if;

  begin
    insert into garden_days (user_id, day, first_at)
    values (new.user_id, garden_local_day(new.user_id, new.completed_at), new.completed_at)
    on conflict (user_id, day) do nothing;
  exception when others then
    -- The garden is decoration on the task write. Losing one day is better
    -- than failing the completion the user asked for.
    raise warning 'garden day not recorded for task %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

comment on function task_record_garden_day() is
  'AFTER INSERT/UPDATE OF completed_at on tasks: record the local day as a day worked. Skips list items and deleted rows, never deletes, and never fails the task write.';

drop trigger if exists tasks_record_garden_day on tasks;
create trigger tasks_record_garden_day
  after insert or update of completed_at on tasks
  for each row execute function task_record_garden_day();

-- Neither function is meant to be called through /rest/v1/rpc. A trigger
-- still fires after this: Postgres checks EXECUTE when the trigger is
-- created, not when it runs.
revoke execute on function task_record_garden_day() from public, anon, authenticated;
revoke execute on function garden_local_day(uuid, timestamptz) from public, anon, authenticated;

-- Backfill every day already worked. Soft-deleted rows still within the
-- purge hour are skipped, the same as the trigger skips them.
insert into garden_days (user_id, day, first_at)
select t.user_id, garden_local_day(t.user_id, t.completed_at), min(t.completed_at)
  from tasks t
 where t.completed_at is not null
   and t.is_list_item = false
   and t.deleted_at is null
 group by t.user_id, garden_local_day(t.user_id, t.completed_at)
on conflict (user_id, day) do nothing;
