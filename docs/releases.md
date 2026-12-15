# Releases

A merge to `main` goes to two places, and each has its own rule.

| Where | What sends it | What it waits for |
| --- | --- | --- |
| Phones (the `preview` channel) | `eas-update.yml`, called by `ci.yml` | `CI passed` and `Android app` on the same commit, then the production schema check |
| The live site, dodone.byebrianwong.com | Vercel, by itself | Nothing. See [Making the live site wait for CI](#making-the-live-site-wait-for-ci) |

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
| A CI job, or `CI passed` | Phones did not get this commit. The live site did. | Fix it in a new pull request. Its run also publishes the phone changes that were held back. |
| `Android app` | The same. The app broke on the emulator, or the emulator did. | Read the job's log, and the screenshots in its `android-e2e` artifact. "Re-run failed jobs" if the emulator was at fault, or fix it in a new pull request. |
| `Production schema before the update` | Phones did not get this commit, because production lacks what it names. | `supabase db push --linked`, then "Re-run failed jobs" on that run. |
| `Production schema` | The live site is running code that needs something production lacks. | `supabase db push --linked`, then "Re-run failed jobs". |
| `Live site` | A page or the API route answered wrongly three times. | Open the page. If it is broken, use Instant Rollback in Vercel, then fix it. |
| "Vercel could not deploy this commit" | The site still runs the previous version. | Read the build log in Vercel. |
| `Publish to phones` | Expo or the bundle failed. | "Re-run failed jobs". The next merge also retries it, whatever it touches. |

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

## Making the live site wait for CI

Not turned on. It is a setting on the Vercel project, so it is Brian's decision.

By default Vercel puts a production build on the live domain as soon as the build finishes.
With a Deployment Check it still builds at once, and holds the build back until the check
passes.

1. In the Vercel project, open Settings → Environments → Production and make sure
   production domains are assigned automatically. The check relies on it.
2. Open Settings → Build and Deployment → Deployment Checks → Add Checks.
3. Choose GitHub as the provider, then select `CI passed`.

What changes:

- The live site updates when CI ends, some minutes later than now.
- A commit that fails CI never reaches the live site. The previous version stays up.
- **Force Promote** on the deployment's page releases a build without waiting.
- Renaming the `CI passed` job would hold every deploy until the setting is updated.
- **Check `after-deploy.yml` on the first deploy after turning it on.** It starts when Vercel
  tells GitHub the deployment succeeded. Vercel's documentation does not say whether that
  comes before or after a held build goes live. If it comes before, the site check tests the
  previous version, and the trigger should change to `repository_dispatch` with the type
  `vercel.deployment.promoted`.

Vercel's own description: <https://vercel.com/docs/deployment-checks>.
