import "react-native-url-polyfill/auto";
// Before createClient: gives auth-js the Web Crypto it needs for an S256
// PKCE challenge. See web-crypto-polyfill.ts.
import "./web-crypto-polyfill";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import {
  GardenApi,
  AisleTermsApi,
  AttachmentsApi,
  PantryApi,
  TasksApi,
  ProjectsApi,
  UserPrefsApi,
  LocationsApi,
} from "@do-done/api-client";
import { guardTasksApi } from "./guard-tasks-api";
import { fetchWithTimeout } from "./fetch-timeout";
import { authStorageKey } from "./account";
import { accountStore } from "./account-store";
import { failFastGetSession, guardedFetch } from "./signed-in-fetch";

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!;

// During Expo's Node SSR pre-render `window` is undefined and AsyncStorage
// will throw. Use a no-op storage adapter in that environment.
const isClient = typeof window !== "undefined";
const noopStorage = {
  getItem: async () => null,
  setItem: async () => {},
  removeItem: async () => {},
};

/** Where the session is stored, and under which key. */
export const authStorage = isClient ? AsyncStorage : noopStorage;
export const AUTH_STORAGE_KEY = authStorageKey(SUPABASE_URL);

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: authStorage,
    storageKey: AUTH_STORAGE_KEY,
    autoRefreshToken: isClient,
    persistSession: isClient,
    detectSessionInUrl: false,
    // PKCE, so Google sign-in returns a one-time code rather than the tokens
    // themselves. On Android any app can register the `dodone://` scheme, and
    // a code is useless to it without the verifier this client stored. See
    // lib/google-sign-in.ts. The challenge is S256 once web-crypto-polyfill.ts
    // has expo-crypto to work with, and "plain" on a build without it.
    flowType: 'pkce',
  },
  // A stuck request must fail rather than wait forever. See fetch-timeout.ts.
  // And none may go out as an anonymous visitor. See signed-in-fetch.ts.
  global: {
    fetch: guardedFetch(fetchWithTimeout(fetch), {
      publicKey: SUPABASE_ANON_KEY,
      isSignedIn: () => accountStore.current().session !== null,
      onRefreshUnreachable: accountStore.refreshUnreachable,
    }),
  },
});

// supabase-js asks this for a token before every request. auth-js itself does
// not go through it, so it still refreshes on its own timer.
supabase.auth.getSession = failFastGetSession(
  supabase.auth.getSession.bind(supabase.auth),
  () => accountStore.current().status === "offline"
);

// Who is signed in comes from the stored session, so it is known at launch
// with no network, even when the token has expired. See account.ts.
accountStore.connect({
  readStored: () => authStorage.getItem(AUTH_STORAGE_KEY),
  onAuthEvent: (listener) => {
    if (isClient) supabase.auth.onAuthStateChange(listener);
  },
});

/** The signed-in user's id, read from the stored session. No network. */
export async function getUserId(): Promise<string | undefined> {
  return (await accountStore.ready()).session?.user.id;
}

// Memoize the API instances per user so callers don't allocate a new client on
// every tap. Rebuilt only when the signed-in user changes.
let tasksApi: TasksApi | undefined;
let tasksApiUserId: string | undefined;
let projectsApi: ProjectsApi | undefined;
let projectsApiUserId: string | undefined;

export async function getTasksApi(): Promise<TasksApi> {
  const userId = await getUserId();
  if (!tasksApi || tasksApiUserId !== userId) {
    tasksApi = guardTasksApi(new TasksApi(supabase, userId));
    tasksApiUserId = userId;
  }
  return tasksApi;
}

export async function getProjectsApi(): Promise<ProjectsApi> {
  const userId = await getUserId();
  if (!projectsApi || projectsApiUserId !== userId) {
    projectsApi = new ProjectsApi(supabase, userId);
    projectsApiUserId = userId;
  }
  return projectsApi;
}

let aisleTermsApi: AisleTermsApi | undefined;
let aisleTermsApiUserId: string | undefined;

export async function getAisleTermsApi(): Promise<AisleTermsApi> {
  const userId = await getUserId();
  if (!aisleTermsApi || aisleTermsApiUserId !== userId) {
    aisleTermsApi = new AisleTermsApi(supabase, userId);
    aisleTermsApiUserId = userId;
  }
  return aisleTermsApi;
}

let pantryApi: PantryApi | undefined;
let pantryApiUserId: string | undefined;

export async function getPantryApi(): Promise<PantryApi> {
  const userId = await getUserId();
  if (!pantryApi || pantryApiUserId !== userId) {
    pantryApi = new PantryApi(supabase, userId);
    pantryApiUserId = userId;
  }
  return pantryApi;
}

let locationsApi: LocationsApi | undefined;
let locationsApiUserId: string | undefined;

export async function getLocationsApi(): Promise<LocationsApi> {
  const userId = await getUserId();
  if (!locationsApi || locationsApiUserId !== userId) {
    locationsApi = new LocationsApi(supabase, userId);
    locationsApiUserId = userId;
  }
  return locationsApi;
}

let attachmentsApi: AttachmentsApi | undefined;
let attachmentsApiUserId: string | undefined;

/**
 * Attachments for the *signed-in* user.
 *
 * The task editor builds its own instance from `task.user_id`, which is what a
 * surface holding a loaded task should do. This one is for the surfaces that
 * have no task yet — the quick-add composers, in the app and in the widget,
 * which upload a voice note the moment the task they just created comes back.
 */
export async function getAttachmentsApi(): Promise<AttachmentsApi> {
  const userId = await getUserId();
  if (!attachmentsApi || attachmentsApiUserId !== userId) {
    attachmentsApi = new AttachmentsApi(supabase, userId);
    attachmentsApiUserId = userId;
  }
  return attachmentsApi;
}

let userPrefsApi: UserPrefsApi | undefined;
let userPrefsApiUserId: string | undefined;

export async function getUserPrefsApi(): Promise<UserPrefsApi> {
  const userId = await getUserId();
  if (!userPrefsApi || userPrefsApiUserId !== userId) {
    userPrefsApi = new UserPrefsApi(supabase, userId);
    userPrefsApiUserId = userId;
  }
  return userPrefsApi;
}

/**
 * The garden's API and the user id its randomness is seeded from. The id
 * comes back with the API because the garden has to look the same on every
 * device, which only the account id can promise.
 */
export async function getGarden(): Promise<{ api: GardenApi; userId: string | undefined }> {
  const userId = await getUserId();
  return { api: new GardenApi(supabase, userId), userId };
}
