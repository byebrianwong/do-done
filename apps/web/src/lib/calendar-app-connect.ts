/**
 * Connecting Google Calendar from the phone.
 *
 * Google has one redirect URI registered: the web app's
 * `/api/calendar/callback`. So the phone's flow goes through that callback
 * too, and three things differ from the web flow:
 *
 * 1. The phone starts it with a Bearer token, not a cookie. `/api/calendar/
 *    connect/app` signs an OAuth `state` that names the token's user, expires
 *    in ten minutes, and carries the hash of a verifier that only the app is
 *    given.
 * 2. The callback sees that `state`, checks the signature, and sends the
 *    browser to the fixed `APP_RETURN_URL` with Google's one-time code. It
 *    does not exchange the code itself, because the in-app browser has no
 *    DoDone session to store the tokens under.
 * 3. The app posts the code, the state and the verifier back to
 *    `/api/calendar/connect/app/finish` with its Bearer token. The server
 *    exchanges the code only when the state is valid, names the same user as
 *    the token, and the verifier matches.
 *
 * Why it is safe:
 * - The access token never goes in a URL. Only Google's code does, and the
 *   code is useless without the client secret, which stays on the server.
 * - The return target is a constant, never read from the request, so the
 *   callback cannot be used as an open redirect.
 * - Someone who sends a victim their own signed link gets nothing: the code
 *   lands on the victim's phone, and the victim's token names a different
 *   user than the state, so finish refuses it.
 * - The verifier means an intercepted code and state still cannot be
 *   finished by anyone but the app that started the flow.
 *
 * Pure apart from `node:crypto`, so the node suite covers it.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Where the callback sends the browser after a phone-started flow. */
export const APP_RETURN_URL = "dodone://calendar/connected";

/** How long a signed state is accepted. Google's own codes last about as long. */
export const APP_STATE_TTL_MS = 10 * 60_000;

/** Marks a state as phone-started. A web state is a bare user id. */
const STATE_PREFIX = "app1.";

export interface AppConnectState {
  /** The DoDone user the flow was started for. */
  uid: string;
  /** Epoch ms after which the state is refused. */
  exp: number;
  /** SHA-256 of the verifier, hex. */
  vh: string;
  /** The Google redirect URI the flow used. The code exchange must repeat it. */
  ru: string;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function mac(body: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(body).digest();
}

/**
 * The key states are signed with. Derived from the Google client secret, which
 * every deployment that can run this flow already has, so no new environment
 * variable is needed. The prefix keeps this key apart from any other use of
 * the secret.
 */
export function appStateSecret(
  clientSecret: string | undefined = process.env.GOOGLE_CLIENT_SECRET
): string {
  if (!clientSecret) throw new Error("GOOGLE_CLIENT_SECRET must be set");
  return createHash("sha256")
    .update(`dodone-calendar-app-state:${clientSecret}`)
    .digest("hex");
}

export function newVerifier(): string {
  return b64url(randomBytes(32));
}

export function hashVerifier(verifier: string): string {
  return createHash("sha256").update(verifier).digest("hex");
}

export function signAppState(state: AppConnectState, secret: string): string {
  const body = b64url(Buffer.from(JSON.stringify(state), "utf8"));
  return `${STATE_PREFIX}${body}.${b64url(mac(body, secret))}`;
}

/** True when the state came from a phone-started flow, valid or not. */
export function isAppState(state: string | null | undefined): state is string {
  return typeof state === "string" && state.startsWith(STATE_PREFIX);
}

/**
 * A redirect URI the phone flow may use: the web app's own callback, over
 * https, or over http on localhost for local testing. The URI is signed into
 * the state, so this is a second check rather than the only one.
 */
export function isCallbackUri(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.pathname !== "/api/calendar/callback" || u.search || u.hash) return false;
  if (u.protocol === "https:") return true;
  return (
    u.protocol === "http:" &&
    (u.hostname === "localhost" || u.hostname === "127.0.0.1")
  );
}

/**
 * The state's contents when its signature is good and it has not expired;
 * otherwise null. Never throws on malformed input.
 */
export function verifyAppState(
  state: string,
  secret: string,
  now: number = Date.now()
): AppConnectState | null {
  if (!isAppState(state)) return null;
  const rest = state.slice(STATE_PREFIX.length);
  const dot = rest.indexOf(".");
  if (dot <= 0 || dot !== rest.lastIndexOf(".")) return null;
  const body = rest.slice(0, dot);
  const sig = Buffer.from(rest.slice(dot + 1), "base64url");
  const expected = mac(body, secret);
  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as Record<string, unknown>;
  if (
    typeof p.uid !== "string" ||
    !p.uid ||
    typeof p.exp !== "number" ||
    typeof p.vh !== "string" ||
    typeof p.ru !== "string"
  ) {
    return null;
  }
  if (p.exp <= now) return null;
  if (!isCallbackUri(p.ru)) return null;
  return { uid: p.uid, exp: p.exp, vh: p.vh, ru: p.ru };
}

/** True when `verifier` is the one whose hash the state carries. */
export function verifierMatches(state: AppConnectState, verifier: string): boolean {
  const a = Buffer.from(hashVerifier(verifier), "hex");
  const b = Buffer.from(state.vh, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The app URL the callback redirects to. Either a code plus the state it was
 * started with, or an error. The base is always `APP_RETURN_URL`.
 */
export function appReturnUrl(
  params: { code: string; state: string } | { error: string }
): string {
  const q = new URLSearchParams(
    "error" in params
      ? { error: params.error }
      : { code: params.code, state: params.state }
  );
  return `${APP_RETURN_URL}?${q.toString()}`;
}
