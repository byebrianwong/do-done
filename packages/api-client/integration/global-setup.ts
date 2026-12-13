import type { TestProject } from "vitest/node";
import { localSupabase, queryLocal } from "../../../tools/testing/local-supabase.mjs";

interface Table {
  name: string;
  rls: boolean;
  columns: string[];
}

declare module "vitest" {
  export interface ProvidedContext {
    supabaseUrl: string;
    anonKey: string;
    serviceKey: string;
    tables: Table[];
  }
}

/** Every table in `public`, read from the catalog rather than listed by hand. */
const TABLES_SQL = `
  select c.relname as name, c.relrowsecurity as rls,
         (select json_agg(a.attname) from pg_attribute a
           where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
   order by 1`;

export default function setup(project: TestProject): void {
  const { url, anonKey, serviceKey } = localSupabase();
  project.provide("supabaseUrl", url);
  project.provide("anonKey", anonKey);
  project.provide("serviceKey", serviceKey);
  project.provide("tables", queryLocal(TABLES_SQL) as Table[]);
}
