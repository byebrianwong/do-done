#!/usr/bin/env node
// Fails if production's database lacks a table, column or function that the
// migrations in this checkout create. Migrations are applied by hand, so a merge
// can ship code whose migration never ran.
//
// What should exist is read from a local database that has just had every
// migration applied (`supabase db start`). Nothing here is listed by hand.
//
// It only reads, with the public key that ships in the app. It asks for zero
// rows, and it never prints a key or a row.
//
// It cannot see a change to a function's body, a trigger, a policy, an index or
// a column's type. The public key gets the same answer either way.
//
//   EXPO_PUBLIC_SUPABASE_URL=… EXPO_PUBLIC_SUPABASE_ANON_KEY=… \
//     node tools/release/schema.mjs [--also table.column]
import { readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { queryLocal } from "../testing/local-supabase.mjs";
import { retry } from "./retry.mjs";

/** A column no table will ever have. */
const ABSENT = "dodone_absent_column";

const MISSING_COLUMN = "42703";
const MISSING_TABLE = "PGRST205";
const MISSING_FUNCTION = "PGRST202";
/** "Permission denied" comes after the names are looked up, so they exist. */
const NO_PERMISSION = "42501";

const TABLES_SQL = `
  select c.relname as name,
         (select json_agg(a.attname order by a.attnum) from pg_attribute a
           where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
   order by 1`;

// The functions the API exposes: not a trigger, not from an extension, and every
// argument named.
const FUNCTIONS_SQL = `
  select p.proname as name,
         coalesce((select jsonb_agg(a.name order by a.n)
                     from unnest(p.proargnames, p.proargmodes) with ordinality as a(name, mode, n)
                    where coalesce(a.mode, 'i') in ('i', 'b', 'v')), '[]') as args
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.prokind = 'f'
     and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
     and (p.pronargs = 0 or (p.proargnames is not null and not '' = any (p.proargnames)))
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
   order by 1, 2`;

export function localSchema() {
  const applied = new Set(
    queryLocal("select version from supabase_migrations.schema_migrations").map((r) => r.version),
  );
  const unapplied = readdirSync(new URL("../../supabase/migrations/", import.meta.url))
    .filter((file) => file.endsWith(".sql") && !applied.has(file.split("_")[0]));
  if (unapplied.length > 0) {
    throw new Error(
      `The local database has not had every migration applied, so it cannot say what production needs. Missing: ${unapplied.join(", ")}`,
    );
  }
  return { tables: queryLocal(TABLES_SQL), functions: queryLocal(FUNCTIONS_SQL) };
}

/**
 * The PostgREST or Postgres error code for a GET, or null when it succeeded.
 * Throws when the answer says nothing about the schema.
 */
async function errorCode({ url, key, fetch }, path) {
  return retry(async () => {
    const response = await fetch(`${url}/rest/v1/${path}`, {
      headers: { apikey: key },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) return null;
    const { code } = await response.json().catch(() => ({}));
    if ([MISSING_COLUMN, MISSING_TABLE, MISSING_FUNCTION, NO_PERMISSION].includes(code)) return code;
    throw new Error(`Production answered ${response.status} (${code ?? "no code"}), which says nothing about the schema.`);
  });
}

const selectPath = (table, columns) =>
  `${encodeURIComponent(table)}?select=${columns.map(encodeURIComponent).join(",")}&limit=0`;

/** What production lacks, as one line each. Empty means it has everything. */
export async function missingFrom(production, { tables, functions }) {
  const missing = [];

  for (const { name, columns } of tables) {
    const code = await errorCode(production, selectPath(name, columns));
    if (code === MISSING_TABLE) missing.push(`table ${name}`);
    if (code !== MISSING_COLUMN) continue;
    // Postgres names only the first missing column, so ask about each one.
    for (const column of columns) {
      if ((await errorCode(production, selectPath(name, [column]))) === MISSING_COLUMN) {
        missing.push(`column ${name}.${column}`);
      }
    }
  }

  for (const { name, args } of functions) {
    // Filtering on a column the result does not have makes Postgres reject the
    // query before it runs the function. PostgREST looks the function up by name
    // and argument names before that, and answers PGRST202 if there is none.
    const query = [...args.map((arg) => `${encodeURIComponent(arg)}=`), `${ABSENT}=eq.1`].join("&");
    const code = await errorCode(production, `rpc/${encodeURIComponent(name)}?${query}`);
    if (code === MISSING_FUNCTION) missing.push(`function ${name}(${args.join(", ")})`);
  }

  return missing;
}

/** Throws unless production reports a column that cannot exist as missing. */
export async function assertCanSeeMissing(production, table) {
  const code = await errorCode(production, selectPath(table, [ABSENT]));
  if (code !== MISSING_COLUMN) {
    throw new Error(
      `Production did not report ${table}.${ABSENT} as missing, so this check would pass whatever the database looked like.`,
    );
  }
}

async function main(args) {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY must both be set.");
  }
  const schema = localSchema();
  if (args[0] === "--also") {
    const [table, column] = args[1].split(".");
    schema.tables.find((t) => t.name === table).columns.push(column);
  }

  const production = { url, key, fetch };
  await assertCanSeeMissing(production, "tasks");
  const missing = await missingFrom(production, schema);

  if (missing.length > 0) {
    console.error("Production's database is missing:\n");
    for (const item of missing) console.error(`  ${item}`);
    console.error("\nApply the migrations with `supabase db push --linked`, then re-run this job.");
    process.exitCode = 1;
    return;
  }
  const columns = schema.tables.reduce((sum, t) => sum + t.columns.length, 0);
  console.log(
    `Production has all ${schema.tables.length} tables, ${columns} columns and ${schema.functions.length} functions the migrations create.`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
