-- Task search that also finds near-misses: "Natura" finds "Natera", and
-- "Nater" finds it too.
--
-- Full-text search compares whole words after stemming, so one wrong or missing
-- letter finds nothing. `search_tasks` returns the full-text matches first, then
-- tasks whose title is close to the query, and says which row is which.
--
-- Closeness is trigram similarity (pg_trgm): how many three-letter pieces two
-- words share. Task titles are short, and this needs no outside service, which
-- embeddings would.
--
-- WHO IT SEARCHES. The caller passes the user id and the function filters on it.
-- It must not use auth.uid() for that: the MCP server connects with the
-- service role, which bypasses RLS and has no auth.uid(). The function is
-- SECURITY INVOKER, so a signed-in caller who passes someone else's id still
-- only sees rows RLS lets them read, which is none.
--
-- DEPLOY ORDER. Either way round works. `TasksApi.search` falls back to the
-- full-text query when this function does not exist.
--
-- NUMBERING. Past every version in the ledger at the time of writing
-- (20261207000001). Re-check `supabase migration list --linked` at merge time.

create extension if not exists pg_trgm with schema extensions;

-- Partial, because search never returns the rows it leaves out.
create index if not exists idx_tasks_title_trgm
  on tasks using gin (title extensions.gin_trgm_ops)
  where deleted_at is null and is_list_item = false;

-- The threshold below is stored on the function, and Postgres only lets a
-- non-superuser name an extension's setting once the extension's library is
-- loaded in the session. Calling any of its functions loads it.
do $$
begin
  perform extensions.show_trgm('load');
end;
$$;

create or replace function search_tasks(
  p_user uuid,
  p_query text,
  p_limit integer default 20
)
returns table (task tasks, near_miss boolean)
language plpgsql
stable
security invoker
set search_path = public, extensions
-- What the `%>` operator below compares against. See "near" in the body.
set pg_trgm.word_similarity_threshold = 0.33
as $$
declare
  v_tsquery tsquery := websearch_to_tsquery('english', p_query);
  v_words text[];
  v_longest text;
begin
  -- Quotes, `or` and `-word` ask for something exact, and the near-miss half
  -- does not understand them: it would read "bill -rent" as wanting "rent". So
  -- a query that uses one gets full-text matches only.
  if p_query !~ '"|(^|\s)-\S' and p_query !~* '\mor\M' then
    -- Words full-text search ignores ("the", "to") are dropped here too, unless
    -- the query has no others. Someone part-way through typing "theatre" has
    -- typed "the".
    select coalesce(
             array_agg(w) filter (where length(to_tsvector('english', w)) > 0),
             array_agg(w)
           )
      into v_words
      from regexp_split_to_table(lower(p_query), '[^[:alnum:]]+') as w
     where w <> '';

    select w into v_longest
      from unnest(v_words) as w
     order by char_length(w) desc
     limit 1;
  end if;

  return query
  with hits as (
    select t as hit, false as is_near, ts_rank(t.fts, v_tsquery) as score
      from tasks t
     where t.user_id = p_user
       and t.deleted_at is null
       and t.is_list_item = false
       and t.fts @@ v_tsquery

    union all

    select t, true, near.score
      from tasks t
     cross join lateral (
       -- One row per word of the query, holding its closest word in the title,
       -- or null when no word in the title is close.
       --
       -- The words are compared one to one. pg_trgm can score a word against a
       -- whole title (`word_similarity`), but that cannot tell a typo from a
       -- shared beginning: "natura" against "Natera" and "garage" against
       -- "garden" both score 0.43. Word against word they score 0.40 and 0.27.
       select bool_and(best.score is not null) as every_word,
              avg(best.score)::real as score
         from unnest(v_words) as w
        cross join lateral (
          select max(similarity(w, tw)) as score
            from regexp_split_to_table(lower(t.title), '[^[:alnum:]]+') as tw
           where
             -- The start of a word, at any length: "nater", "na".
             starts_with(tw, w)
             -- Four letters or more may also sit inside a word ("tera") or be
             -- a misspelling. Shorter words are too alike for either: "car"
             -- and "cat" score the same 0.33 as "recieve" and "receive".
             or (char_length(w) >= 4
                 and (strpos(tw, w) > 0 or similarity(w, tw) >= 0.33))
        ) best
     ) near
     where t.user_id = p_user
       and t.deleted_at is null
       and t.is_list_item = false
       and not (t.fts @@ v_tsquery)
       -- The only line here the trigram index can answer, so it runs on the
       -- longest word, which is the most selective. It never drops a row the
       -- rule above would keep: everything that rule accepts scores at least
       -- 0.33 here.
       and t.title %> v_longest
       -- Every word has to be close to something in the title, the same rule
       -- full-text search has. "pay the rent" is not a near-miss for "Pay the
       -- bill".
       and near.every_word
  )
  select h.hit, h.is_near
    from hits h
   order by h.is_near, h.score desc, (h.hit).sort_order, (h.hit).id
   limit least(greatest(coalesce(p_limit, 20), 1), 100);
end;
$$;

comment on function search_tasks(uuid, text, integer) is
  'One user''s live tasks matching p_query: full-text matches first, then titles close to it (near_miss = true).';

revoke execute on function search_tasks(uuid, text, integer) from public, anon;
grant execute on function search_tasks(uuid, text, integer) to authenticated, service_role;
