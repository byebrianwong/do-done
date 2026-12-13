import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { inject } from "vitest";
import {
  AisleTermsApi,
  AttachmentsApi,
  BusynessApi,
  GardenApi,
  LocationsApi,
  PantryApi,
  ProjectsApi,
  TasksApi,
  UserPrefsApi,
} from "../src/index.js";

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

/** Bypasses row-level security. For setup and for asserting on hidden rows. */
export const admin: SupabaseClient = createClient(
  inject("supabaseUrl"),
  inject("serviceKey"),
  noSession
);

/** Every API class, and the method names that tests have called on each. */
const CLASSES = {
  tasks: TasksApi,
  projects: ProjectsApi,
  locations: LocationsApi,
  pantry: PantryApi,
  aisles: AisleTermsApi,
  garden: GardenApi,
  prefs: UserPrefsApi,
  attachments: AttachmentsApi,
  busyness: BusynessApi,
} as const;
type ApiName = keyof typeof CLASSES;

const SOURCE_FILE: Record<ApiName, string> = {
  tasks: "tasks.ts",
  projects: "projects.ts",
  locations: "locations.ts",
  pantry: "pantry.ts",
  aisles: "aisle-terms.ts",
  garden: "garden.ts",
  prefs: "user-prefs.ts",
  attachments: "attachments.ts",
  busyness: "busyness.ts",
};

const called = new Map<string, Set<string>>();

/** Record which methods a test calls, so `uncalledMethods` can name the rest. */
function recording<T extends object>(name: string, api: T): T {
  const seen = called.get(name) ?? new Set<string>();
  called.set(name, seen);
  return new Proxy(api, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== "function" || typeof prop !== "string") return value;
      return (...args: unknown[]) => {
        seen.add(prop);
        // Bound to the target, so a method calling another method does not
        // count as a test having called it.
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

/** `tasks.foo`, for every public API method no test in this file has called. */
export function uncalledMethods(): string[] {
  return (Object.keys(CLASSES) as ApiName[]).flatMap((name) => {
    const proto = CLASSES[name].prototype as object;
    return Object.getOwnPropertyNames(proto)
      .filter((m) => m !== "constructor" && !PRIVATE_METHODS.has(`${name}.${m}`))
      .filter((m) => !called.get(name)?.has(m))
      .map((m) => `${name}.${m}`);
  });
}

/**
 * Methods marked `private` in the source. The keyword does not exist at
 * runtime, so it is read from the files.
 */
const PRIVATE_METHODS = new Set(
  Object.keys(CLASSES).flatMap((name) => {
    const file = resolve(import.meta.dirname, "../src", SOURCE_FILE[name as ApiName]);
    return [...readFileSync(file, "utf8").matchAll(/^ {2}private (?:async )?(\w+)/gm)].map(
      (match) => `${name}.${match[1]}`
    );
  })
);

export interface TestUser {
  id: string;
  email: string;
  password: string;
  /** Signed in with the anon key, so row-level security applies. */
  client: SupabaseClient;
  tasks: TasksApi;
  projects: ProjectsApi;
  locations: LocationsApi;
  pantry: PantryApi;
  aisles: AisleTermsApi;
  garden: GardenApi;
  prefs: UserPrefsApi;
  attachments: AttachmentsApi;
  busyness: BusynessApi;
}

const created: string[] = [];

/** A new, signed-in user with no data. Deleted by `removeUsers`. */
export async function newUser(): Promise<TestUser> {
  const email = `db-test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  const id = data.user.id;
  created.push(id);

  const client = createClient(inject("supabaseUrl"), inject("anonKey"), noSession);
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;

  return {
    id,
    email,
    password,
    client,
    tasks: recording("tasks", new TasksApi(client, id)),
    projects: recording("projects", new ProjectsApi(client, id)),
    locations: recording("locations", new LocationsApi(client, id)),
    pantry: recording("pantry", new PantryApi(client, id)),
    aisles: recording("aisles", new AisleTermsApi(client, id)),
    garden: recording("garden", new GardenApi(client, id)),
    prefs: recording("prefs", new UserPrefsApi(client, id)),
    attachments: recording("attachments", new AttachmentsApi(client, id)),
    busyness: recording("busyness", new BusynessApi(client, id)),
  };
}

export async function removeUsers(): Promise<void> {
  for (const id of created.splice(0)) await admin.auth.admin.deleteUser(id);
}

/** The result's `data`, or a thrown error carrying what the database said. */
export async function ok<T extends { error: unknown }>(
  result: Promise<T>
): Promise<T> {
  const settled = await result;
  if (settled.error) {
    throw new Error(`Unexpected API error: ${JSON.stringify(settled.error)}`, {
      cause: settled.error,
    });
  }
  return settled;
}
