# Releases

A merge to `main` goes to two places, and each has its own rule.

| Where | What sends it | What it waits for |
| --- | --- | --- |
| Phones (the `preview` channel) | `eas-update.yml`, called by `ci.yml` | `CI passed` and `Android app` on the same commit, then the production schema check |
| The live site, dodone.byebrianwong.com | Vercel | `CI passed` on the same commit. See [The live site waits for CI](#the-live-site-waits-for-ci) |

Migrations are still applied by hand, with `supabase db push --linked`. Apply a
migration that adds something before merging the code that uses it. Nothing here
applies one. The schema check only notices that it was not done.

## The Android app job

It runs the real app on an emulator and takes 9 to 12 minutes, or about 24 when native code
changed. So it runs on `main` after a merge, and not on pull requests.

- **It never holds up a merge.** It is not part of `CI passed`.
- **A mobile bug it catches is already on `main`.** It holds the update back, so phones using
  the `preview` channel do not get it.
- **An update reaches phones about 15 minutes after a merge**, or about 25 when another
  Android run is already going.
- **One runs at a time.** If several merges land while one is running, only the newest waits.
  The others show `Android app` as cancelled, and the newest one's run publishes their changes
  too. That is not a failure and opens no issue.
- **To run it on a branch before merging**, use Actions → CI → Run workflow and pick the
  branch. Do that for a risky mobile change. It publishes nothing.

## The checks

| Check | Script | When it runs |
| --- | --- | --- |
| Production has every table, column and function the migrations create | `tools/release/schema.mjs` | Before an over-the-air update, and after each production deploy |
| The live site answers | `tools/release/site.mjs` | After each production deploy |

Both only read. `after-deploy.yml` also runs them on a pull request that changes them,
and from the Actions tab.

**The schema check cannot see everything.** It asks production's API with the public key
that ships in the app. The API names a missing table, column or function. It says nothing
about a changed function body, trigger, policy, permission, index or column type, so a migration that
changes only those can be missing without a failure here. `supabase migration list --linked`
compares the ledger itself, and needs the database password.

**The site check does not run the pages' JavaScript.** It checks each page's status, some of
its text, and that its scripts load.

To try the schema check on your machine, with production's URL and public key in the
environment:

```bash
supabase db start
node tools/release/schema.mjs
node tools/release/schema.mjs --also tasks.no_such_column
```

The last one must fail. If the local stack is already running from before you pulled,
run `pnpm db:reset` first. The script refuses a database that lacks a migration.

## When a release fails

A failure on `main` opens an issue called "A release from main failed", assigned to the
repository's owner. Later failures are added to it as comments until it is closed. Nothing
closes it automatically.

| What failed | What it means | What to do |
| --- | --- | --- |
| A CI job, or `CI passed` | Neither phones nor the live site got this commit. | Fix it in a new pull request. Its run also publishes the phone changes that were held back. |
| `Android app` | Phones did not get this commit. The live site did. The app broke on the emulator, or the emulator did. | Read the job's log, and the screenshots in its `android-e2e` artifact. "Re-run failed jobs" if the emulator was at fault, or fix it in a new pull request. |
| `Production schema before the update` | Phones did not get this commit, because production lacks what it names. | `supabase db push --linked`, then "Re-run failed jobs" on that run. |
| `Production schema` | The live site is running code that needs something production lacks. | `supabase db push --linked`, then "Re-run failed jobs". |
| `Live site` | A page or the API route answered wrongly three times. | Open the page. If it is broken, use Instant Rollback in Vercel, then fix it. |
| "Vercel could not deploy this commit" | The site still runs the previous version. | Read the build log in Vercel. |
| `Publish to phones` | Expo or the bundle failed. | "Re-run failed jobs". The next merge also retries it, whatever it touches. If Expo refuses the pinned `eas-cli` as too old, raise `EAS_CLI` in `eas-update.yml` and `eas-update-pr.yml`. |

If `Live site` says Vercel's bot protection answered, the site was not checked and may be
fine. Open it, then "Re-run failed jobs" to get a different machine. The same thing happens
to your own address if you run `site.mjs` many times in a row.

If the schema check says production "answered 401", the key in the
`EXPO_PUBLIC_SUPABASE_ANON_KEY` repository secret no longer works.

## What decides whether phones get an update

`tools/release/plan-update.mjs`, after `CI passed` and `Android app`:

- **Nothing is published when `apps/mobile`, `packages` and `eas-update.yml` are the same as
  in the last update.** It compares with the last commit that was published, not with the
  previous commit. If CI fails on a phone change and the fix only touches the web app, the
  fix's run still has to publish that phone change.
- **A commit is skipped when a newer one on `main` has already passed both.** The newer run
  publishes. Two merges close together can finish CI in either order, and publishing the
  older one last would move phones backwards.
- **Started by hand** (Actions → EAS Update → Run workflow), it always publishes, as long as
  `CI passed` and `Android app` have succeeded on that commit.

The record of what phones have is the list of GitHub deployments to the `mobile-preview`
environment. Each successful publish adds one.

## The live site waits for CI

Turned on 2026-12-15. It is a Deployment Check on the Vercel project `do-done-web`, not a
file in this repo. Vercel still builds a merge at once. It puts the build on the live domain
only after `CI passed` succeeds on that commit.

- **A commit that fails CI does not reach the live site.** The previous version stays up.
- **It adds little time.** On the last two merges before it was turned on, CI finished 10 and
  28 seconds after Vercel did.
- **It does not wait for `Android app`.** That job tests the phone app.
- **Only production waits.** Preview deploys do not.
- **Do not rename the `CI passed` job, or give another job that name.** Vercel finds the
  check by name. After a rename every deploy is held until the setting is changed.
- **To release a build without waiting**, use Force Promote on the deployment's page in
  Vercel.
- **It stops waiting after an hour** (`timeout` is 3600 seconds). Vercel does not document
  what happens to the build then.

To see the setting, or turn it off:

```bash
vercel projects checks do-done-web
vercel projects checks remove <check id> do-done-web
```

It relies on production domains being assigned automatically (Settings → Environments →
Production), which they are.

**Seen working on the first merge after it was turned on** (`b571e6b`, 2026-12-15). Vercel
finished the build at 18:19:02 UTC, `CI passed` succeeded at 18:21:22, and the build went live
at 18:21:26. `after-deploy.yml` started after that, so it tested the new version. A commit that
fails CI has not been seen yet.

Vercel's own description: <https://vercel.com/docs/deployment-checks>.
