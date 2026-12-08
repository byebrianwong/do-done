-- Completing a repeating task creates its next occurrence as a new row.
-- `repeated_from` points that new row at the completed task it came from.
--
-- It exists for one job: reopening the completed task (the undo toast, the
-- editor's checkbox, the Completed list) has to find the occurrence it created
-- and take it back, or every undo would leave a second copy of the task behind.
-- `TasksApi.update` and `TasksApi.reopen` do that lookup. See root CLAUDE.md,
-- *Repeating tasks*.
--
-- `on delete set null`: purging the completed task must not take the live
-- occurrence with it. The link only matters inside the undo window anyway.

alter table tasks
  add column if not exists repeated_from uuid references tasks(id) on delete set null;

comment on column tasks.repeated_from is
  'The completed repeating task this row was created from as its next occurrence. Null for tasks a person created. Written only by TasksApi.';

-- The lookup is "open rows created from this task", run on every completion of
-- a repeating task and every reopen of a completed one. Partial, because nearly
-- every row is null here.
create index if not exists idx_tasks_repeated_from
  on tasks (repeated_from)
  where repeated_from is not null;
