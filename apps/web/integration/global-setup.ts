import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    supabaseUrl: string;
    publishableKey: string;
    serviceKey: string;
    /** The signing key the stack trusts, as JWK JSON. */
    signingKey: string;
    /** The stack's folder, for `supabase db query --workdir`. */
    workdir: string;
  }
}

/**
 * Start a throwaway Supabase from `supabase/migrations`, with a signing key
 * generated here, and remove it afterwards.
 *
 * It has its own project id and ports, so it does not touch another local
 * stack, and nothing here can reach the production project.
 */
const CONFIG = `
project_id = "do-done-mcp-rls"
[api]
port = 56321
schemas = ["public", "graphql_public"]
extra_search_path = ["public", "extensions"]
max_rows = 1000
[db]
port = 56322
shadow_port = 56320
major_version = 17
[db.seed]
enabled = false
[auth]
enabled = true
signing_keys_path = "./signing_keys.json"
[storage]
enabled = true
[realtime]
enabled = false
[studio]
enabled = false
[local_smtp]
enabled = false
[analytics]
enabled = false
[edge_runtime]
enabled = false
`;

export default function setup(project: TestProject): () => void {
  const workdir = mkdtempSync(join(tmpdir(), "dodone-mcp-rls-"));
  const supabase = (...args: string[]) =>
    execFileSync("supabase", [...args, "--workdir", workdir], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    });
  const stop = () => {
    supabase("stop", "--no-backup");
    rmSync(workdir, { recursive: true, force: true });
  };

  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = {
    ...privateKey.export({ format: "jwk" }),
    kid: randomUUID(),
    alg: "ES256",
    use: "sig",
    key_ops: ["sign", "verify"],
  };

  mkdirSync(join(workdir, "supabase"));
  writeFileSync(join(workdir, "supabase/config.toml"), CONFIG);
  writeFileSync(join(workdir, "supabase/signing_keys.json"), JSON.stringify([jwk]));
  cpSync(
    resolve(import.meta.dirname, "../../../supabase/migrations"),
    join(workdir, "supabase/migrations"),
    { recursive: true }
  );

  try {
    // Clear away a stack left behind by a run that was killed.
    supabase("stop", "--no-backup");
    supabase("start");
    const status = JSON.parse(supabase("status", "-o", "json")) as Record<string, string>;
    project.provide("supabaseUrl", status.API_URL!);
    project.provide("publishableKey", status.PUBLISHABLE_KEY!);
    project.provide("serviceKey", status.SECRET_KEY!);
    project.provide("signingKey", JSON.stringify(jwk));
    project.provide("workdir", workdir);
  } catch (e) {
    stop();
    throw e;
  }
  return stop;
}
