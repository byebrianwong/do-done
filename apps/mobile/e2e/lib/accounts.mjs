// One account per flow, with the data that flow expects, and what the database
// should hold once the flow has run.
//
// Every account is new and is deleted afterwards. They are made with the service
// key, which localSupabase() hands out for this machine only.
import { createClient } from "@supabase/supabase-js";
import { AttachmentsApi, ProjectsApi, TasksApi, UserPrefsApi } from "@do-done/api-client";
import { localSupabase } from "../../../../tools/testing/local-supabase.mjs";

const { url, anonKey, serviceKey } = localSupabase();

/**
 * The stack closes connections that sit idle, and these sit idle while the
 * flows run. The first request afterwards goes out on a dead one, so it never
 * arrives and is safe to send again.
 */
async function fetchAgain(input, init) {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (error.cause?.code !== "UND_ERR_SOCKET") throw error;
    return fetch(input, init);
  }
}
const noSession = {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: fetchAgain },
};
const admin = createClient(url, serviceKey, noSession);

/** The row a write returned, or the reason there is none. */
export async function ok(write) {
  const { data, error } = await write;
  if (error) throw error;
  return data;
}

export async function createAccount({ email, password, timezone }) {
  const { user } = await ok(admin.auth.admin.createUser({ email, password, email_confirm: true }));
  const client = createClient(url, anonKey, noSession);
  await ok(client.auth.signInWithPassword({ email, password }));
  await ok(new UserPrefsApi(client, user.id).updateTimezone(timezone));
  return {
    id: user.id,
    email,
    tasks: new TasksApi(client, user.id),
    projects: new ProjectsApi(client, user.id),
    attachments: new AttachmentsApi(client, user.id),
    /** The user's own rows by title, deleted ones included. */
    async row(title) {
      const rows = await ok(admin.from("tasks").select("*").eq("user_id", user.id).eq("title", title));
      if (rows.length !== 1) throw new Error(`Expected one task called "${title}", found ${rows.length}.`);
      return rows[0];
    },
    remove: () => ok(admin.auth.admin.deleteUser(user.id)),
  };
}
