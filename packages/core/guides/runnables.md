---
title: Runnables
---

# runnables/

The runnable registry (Decisions 4, 5, 40, 49, 50): core's runnables, their ids, their manifests, and how an instance adds to and adjusts them through its plugin, its manifests and its deltas.

**Runnable or job (Decision 73).** A _runnable_ is anything `jeeves-scripts run <id>` starts. A _job_ is a runnable registered in jeeves-runner: one with a manifest, scheduled or not. Manifests (`jobs/*.json`), the `jobs.<id>` deltas in the instance config and runner job ids keep the word because they describe runner jobs. `defineJob` is the pre-0.3.0 name of `defineRunnable`, still exported and deprecated. It runs unchanged, but core's ESLint preset (`strictTypeChecked`, so `@typescript-eslint/no-deprecated`) fails an instance's lint on every call, so upgrading an instance to 0.3.0 includes replacing `defineJob` with `defineRunnable` in its `src/` (same signature: a rename, nothing else).

## Runnable ids

A runnable id is the public contract: runner jobs run `node $JEEVES_SCRIPTS_DIR/bin/jeeves-scripts.js run <id> [args...]` (see [cli](./cli.md)). Core's ids:

| Domain | Scheduled (manifest in core) | Manual or event-driven (no manifest) |
| --- | --- | --- |
| `admin` | `admin-check-disk-space`, `admin-check-qdrant-health`, `admin-collect-token-metrics`, `admin-refresh-sessions` (dry unless `--live`; [admin](./admin.md#session-refresh); shipped disabled), `admin-refresh-token-rates`, `admin-review-skill-proposals`, `admin-sweep-orphaned-tmp` | `admin-regenerate-token-metrics`, `admin-report-token-metrics` |
| `calendar` | `calendar-poll` |  |
| `claude` |  | `claude-drain` (run by jeeves-server's claude routes; [claude](./claude.md)), `claude-prune` |
| `convert` |  | `convert-docx-to-md`, `convert-pdf-to-md`, `convert-pdf-to-png` ([convert](./convert.md#runnables)) |
| `email` | `email-poll`, `email-download`, `email-drain-updates`, `email-backfill-historical`, `email-respond` | `email-apply-labels`, `email-inventory` |
| `github` | `github-sync-repos`, `github-sync-issues`, `github-watch`, `github-build-registry`, `github-poll-collabs`, `github-drain-collabs`, `github-sync-files` |  |
| `google-drive` | `google-drive-sync`, `google-drive-mirror-folder` |  |
| `jira` | `jira-refresh-fields`, `jira-sort-backlog` | `jira-backfill`, `jira-drain` |
| `library` | `library-sync-mirrors` ([library](./library.md#library-mirrors)) |  |
| `linear` | `linear-sync-issues`, `linear-sync-comments` | `linear-backfill`, `linear-drain` |
| `meetings` | `meetings-fetch-notes`, `meetings-extract`, `meetings-ingest-notion` |  |
| `meta` | `meta-sweep-duplicates`, `meta-disable-old` |  |
| `punch-list` | `punch-list-refresh-status`, `punch-list-harvest` ([punch list](./punch-list.md); shipped disabled) |  |
| `slack` | `slack-poll`, `slack-refresh-channel-meta` ([slack](./slack.md#channel-meta); shipped disabled) | `slack-backfill-history` ([slack](./slack.md#re-reading-history)) |
| `transcripts` |  | `transcripts-fetch-video` ([transcripts](./transcripts.md)) |
| `x` | `x-poll-posts`, `x-poll-mentions`, `x-poll-feed`, `x-poll-likes`, `x-poll-bookmarks`, `x-drain-queues` | `x-post`, `x-refresh-token`, `x-like`, `x-repost` (kept, Decision 50) |
| `people` |  | `people-propose` |

The scheduled ids are the template's manifest ids. `src/runnables/registry-scheduled.ts` and `src/runnables/registry-on-demand.ts` hold the lists (`src/runnables/registry.ts` joins them); each domain's guide says what its runnables do.

## Declaring a runnable

Every runnable module default-exports `defineRunnable(...)`, exported from the package root:

```ts
import { defineRunnable } from '@karmaniverous/jeeves-scripts-core';

export default defineRunnable({
  id: 'acme-report', // domain-verb[-modifier][-object][-specifier]
  domain: 'acme', // the top-level source folder
  description: 'Report on acme.', // one line for list; registration fails without it when there's no manifest
  name: 'acme/report', // crash-log label; default: the id
  crashDir: () => '/base/acme', // where _crash.log goes; default: the working directory
  prerequisite: () => hasAcmeConfig() || 'no acme block in the instance config',
  doctorCheck: () => hasAcmeCli() || 'acme CLI not found on PATH', // doctor only; run throws on it
  flags: { live: argFlag('--live', 'Write changes') }, // the flags run accepts (see Arguments)
  run: async ({ flags }) => {
    await report(flags.live);
  },
});
```

The declaration is validated with Zod (Decision 31) and returned frozen: the id and domain are lowercase words separated by dashes, and the id starts with its domain and a dash (`acme-report` in `acme`, `google-drive-sync-files` in `google-drive`), so `acme` alone or `report-acme` throws. A runnable without a manifest needs a `description`: core's registry tests check every core one. Importing a runnable module never runs it. Running it (`run <id>`):

1. sets `process.argv` to `[node, <id>, ...args]` (runnable code may read `process.argv.slice(2)` as before) and passes the args as `ctx.args`;
2. checks `prerequisite`: anything but `true` logs `[skip] <reason>` and the run exits 0 (`doctorCheck` is never called here);
3. runs `run` inside `runScript(name ?? id, ..., crashDir)` from `@karmaniverous/jeeves`: an uncaught error is logged, appended to `_crash.log`, and exits 1.

Core's runnables keep the crash labels and crash directories they had before the registry (`email/poll`, `x/poll-posts`, ...; the two that named the removed `core` domain are `admin/qdrant-health-check` and `admin/sweep-orphaned-tmp`), and their inline `[skip]` guards; `prerequisite` is for new runnables (the X handle check is one). No runnable module reads config when imported: each `run` builds its collaborators from config when it runs, and hands its work back (returns or awaits it). `src/runnables/registry-runs.test.ts` imports and runs every core runnable with no loadable config to pin both (Decision 58).

### Job id and config

Every run gets `ctx.jobId`, the runner job id it runs as (Decision 79): the runnable id for an ordinary job, the manifest entry's id for a [job that runs another runnable](#jobs-that-run-another-runnable). `run` also uses it for `process.argv[1]` and in the crash label (the job id when the runnable has no `name`; its `name` for its own job; `<name> (<jobId>)` for a job that runs it under another id, so two jobs never share a label), and `taskFileDispatcher` uses it as the worker's job id unless given a `jobId`.

A runnable that has settings declares them with a Zod `configSchema` and reads them, parsed and typed, from `ctx.config` (Decisions 80, 81); without a `configSchema`, `ctx.config` is `undefined`:

```ts
import { defineRunnable } from '@karmaniverous/jeeves-scripts-core';
import { z } from 'zod';

export default defineRunnable({
  id: 'acme-report',
  domain: 'acme',
  description: 'Report on acme.',
  configSchema: z.object({
    channel: z.string(),
    recipients: z.array(z.string()).default([]),
  }),
  run: async ({ jobId, config }) => {
    // config: { channel: string; recipients: string[] }
    await report(config.channel, config.recipients, stateFor(jobId));
  },
});
```

The values come from `jobs.<id>.config` in the instance config, the runnable's merged with the job's ([config](./config.md#job-config)). Registration parses the config of every job, so `config check`, `list`, `doctor` and `run` fail the same way, naming the job id, on an invalid one; a runnable without a manifest has its config parsed when it runs.

**Declaring a `configSchema` is a promise.** It states that the runnable keys everything it owns by `ctx.jobId` (state files and keys, worker job ids, output paths, task files) and reads its settings from `ctx.config`, never from a hard-coded id or a fixed config key. That is what lets a manifest entry run it again under another job id with its own settings: a runnable that hard-codes its id would share state with every other job running it, so only one with a `configSchema` may be run that way. `google-drive-mirror-folder` is core's first: each mirror is a job running it under its own id with its own config ([google-drive](./google-drive.md#folder-mirror)).

### Failures, skips and exit codes

A runnable never ends the process itself (`process.exit` is a lint error in core). It reports through the framework (Decision 58):

- **Failure:** throw. `runScript` writes the `CRASH (<label>)` line and the runnable's `_crash.log`, and the process exits 1.
- **Clean skip** (a credential or input that isn't configured): an unmet `prerequisite`, or a `[skip] <reason>` line and a return; exit 0.
- **Failure `doctor` can foresee** (the job is configured, but something it needs is missing, such as a command on `PATH`): `run` throws, so the runner's failure alert fires, and the optional `doctorCheck` returns the same reason, which `doctor` reports as `not met` once the `prerequisite` is met. Only `doctor` calls `doctorCheck`; it never skips a run. `library-sync-mirrors` uses it for `git` and `rsync`.
- **Usage error** (a missing or invalid argument): the usage message on stderr and `process.exitCode = 1`, then return.
- **Partial failure** (some items failed, the rest were processed): `process.exitCode = 1` after the run's summary.

A runnable's logic takes its config values, file roots, clients, clock and arguments as parameters; its `run` builds the live ones from `ctx.args` and config when it runs (`run: ({ args }) => main(args, liveDeps())`), so tests pass their own.

### Arguments

A runnable declares the flags it accepts as `defineRunnable({ flags })`, and reads them, parsed, from `ctx.flags`; positionals come from `ctx.args` (everything after `run <id>`). Core's runnables and instance runnables use one convention and one parser from the root export (Decision 59):

- **Boolean options are bare flags:** `--live`, `--dry-run`. Present means `true`; `--live=true` is rejected as an unknown option.
- **Valued options** are `--name value` or `--name=value` (the first `=` splits, so `--services=a=b` gives `a=b`), optionally with a short alias written `-e value`. The first occurrence wins.
- **Positionals** are the arguments that don't start with `-` and aren't the separate value of a valued option. A runnable that takes any declares `positionals`, a usage string such as `'<handle>'`.

```ts
import {
  argFlag,
  argOptional,
  argValue,
  defineRunnable,
  positionalArgs,
} from '@karmaniverous/jeeves-scripts-core';

const flags = {
  live: argFlag('--live', 'Write changes (default: dry run)'), // boolean
  project: argValue('--project', 'ACME', { description: 'Project key' }), // string, default 'ACME'
  env: argOptional('--env', { alias: '-e' }), // string | undefined
};

export default defineRunnable({
  id: 'acme-report',
  domain: 'acme',
  description: 'Report on acme.',
  flags,
  positionals: '<year> <month>',
  run: async ({ args, flags }) => {
    // run acme-report 2026 08 --env=prod --live
    const [year, month] = positionalArgs(args, flags); // ['2026', '08']
    await report({ ...flags, year, month }); // flags is typed from the spec
  },
});
```

**What `run <id>` checks** (#14), before the body runs:

- A runnable that declares `flags` (`flags: {}` for none) accepts only those, plus positionals when it declares `positionals`. Anything else exits 1 with `Unknown option <flag> for <id> (see run <id> --help)` (or `Unexpected argument <arg> ...`). A valued option without a value (at the end, as `--name=`, or followed by an argument starting with `-`, which is then checked on its own and never taken as the value) exits 1 with `<name> requires a value for <id> ...`. Every occurrence is checked, so repeating an option can't hide a flag.
- A runnable that declares no `flags` keeps the old behaviour: it gets every argument unchecked in `ctx.args` (and `ctx.flags` is `{}`), and `run` prints `[deprecated] <id> declares no flags; ...` on stderr when given any flag. **A later minor release rejects undeclared flags for every runnable**, so declare them now.
- `run <id> --help` (or `-h`) prints the usage, description, declared flags with their descriptions and defaults, and the effective manifest, then exits 0 without running anything. It resolves the id as `run` does, a job that runs another runnable included; when the manifests can't be resolved (no instance config, an invalid delta), it prints without the manifest.

Every core runnable declares its flags (a test enforces it). A task-file or Slack dispatcher declares the shared `dispatcherFlags` (`--print-task`, `--dry-run`) from the root export; `taskFileDispatcher` passes the parsed flags on. Check what values mean (a number, a date, a known name) in the runnable, and report a bad one as a usage error. `parseRunnableArgs` stays exported for parsing outside `run`; it is pure, so a test passes its own args.

## Manifests

Core's jobs have a manifest in core, `jobs/<domain>.json`: an object keyed by runnable id (which is also the runner job id) with the runner fields and no `script` (runner jobs run the launcher with `run <id>`):

```json
{
  "slack-poll": {
    "name": "Slack Poll",
    "description": "Poll Slack channels for new messages, auto-discover new channels, and write per-message JSON archives.",
    "schedule": { "freq": "minutely", "interval": 11, "timezone": "UTC" },
    "overlap_policy": "skip",
    "timeout_seconds": 300,
    "enabled": true,
    "prerequisite": "..."
  }
}
```

`schedule` takes every form a jeeves-runner job's schedule takes, and only those (Decision 54): it is validated with the runner's own `validateSchedule`, so a manifest is valid exactly when the runner would accept its schedule.

| Form | Example | Time zone |
| --- | --- | --- |
| Cron expression (croner: five, six or seven fields, or a nickname such as `@daily`) | `"17 */6 * * *"` | The runner host's |
| RRStack, flat: `freq` and `timezone` plus any RRule option (`interval`, `byhour`, `byminute`, `byweekday`, ...) | `{ "freq": "daily", "byhour": 6, "byminute": 0, "timezone": "UTC" }` | `timezone` (an IANA zone), required |
| RRStack, full: `timezone`, optional `timeUnit`, `rules` | `{ "timezone": "UTC", "timeUnit": "ms", "rules": [{ "effect": "event", "options": { "freq": "minutely", "interval": 11 } }] }` | `timezone`, required |

An RRStack schedule may also be written as its JSON string. The runner stores a schedule as a string: a string as written, an object as its JSON (`scheduleText`). An invalid schedule fails with the runner's message. `timeout_seconds` is optional, as in the runner: without it the job has no timeout. `on_failure` is optional too: the Slack target (channel, DM or user id) the runner alerts when a run fails or times out. `null` clears it, so the runner's `notifications.defaultOnFailure` applies. Omitting it registers a new job with no target of its own, which is what core's own manifests do; but the runner's sync writes only the keys a manifest has, so removing `on_failure` from a manifest leaves an existing job's target as it was: set `null` to clear it (#36). A non-null `prerequisite` says what must be set up first; deploy registers only jobs without one. Every manifest is validated with Zod; an invalid entry or an id in two files fails with the file name.

An instance's own manifests are `{root}/jobs/*.json` in the same format. Each id must be a registered runnable that has no core manifest: an instance runnable, or a core runnable that ships without one (for example `x-post`, Decision 50); or the entry sets `runnable` ([below](#jobs-that-run-another-runnable)). A core manifest is changed only by a delta (below). `list` fails, naming the file, on an instance manifest that breaks these rules.

### Jobs that run another runnable

An instance manifest entry may set `"runnable": "<id>"` (Decision 80): the entry is a job that runs that runnable, core's or the instance's, under the entry's id, with the entry's schedule, timeout, failure target, `env` and `args`. One runnable so backs several runner jobs, each with its own schedule and config:

```json
{
  "acme-report-sales": {
    "runnable": "acme-report",
    "name": "Acme Sales Report",
    "description": "The daily sales report.",
    "schedule": {
      "freq": "daily",
      "byhour": 7,
      "byminute": 0,
      "timezone": "UTC"
    },
    "overlap_policy": "skip",
    "enabled": true,
    "prerequisite": null
  },
  "acme-report-ops": {
    "runnable": "acme-report",
    "name": "Acme Ops Report",
    "description": "The daily operations report.",
    "schedule": {
      "freq": "daily",
      "byhour": 6,
      "byminute": 30,
      "timezone": "UTC"
    },
    "overlap_policy": "skip",
    "enabled": true,
    "prerequisite": null
  }
}
```

The launcher runs each as `run <jobId>`, so the run's `ctx.jobId` is the entry's id and its `ctx.config` is the runnable's config with the job's merged over it ([config](./config.md#job-config)). `jobs.<jobId>` deltas apply to the entry as to any manifest. Nothing else changes: the runnable keeps its own manifest, if it has one, and `run <runnableId>` still runs it as itself. `list`, `doctor` and `run <jobId> --help` show such a job as `<jobId> → <runnable>` (`list --json` adds `runnable` to its entry).

Registration (`config check`, `list`, `doctor`, `run`) fails, naming the job id and its file, when:

- the runnable is unknown, or declares no `configSchema` ([above](#job-id-and-config));
- the job id doesn't start with the runnable's domain and a dash (`acme-report-sales` for a runnable in `acme`);
- the job id is a runnable's id, or another manifest's.

Only instance manifests may set `runnable`. Delete an entry to retire its job: it leaves the effective manifests, so jeeves-runner's `sync-jobs` reports the runner job as an orphan and disables it only with `--prune`, as for any removed job.

### Retiring or deleting a core job

A core manifest entry can't be deleted from an instance, so deleting the job in the runner does not retire it:

- **Deleting the runner job only removes it from the runner.** The entry is still in the effective manifests, so the next `jeeves-runner sync-jobs` finds no such job and adds it back, as a new job.
- **To keep it gone, set `jobs.<id>.enabled` to `false`** ([deltas](#instance-deltas)). The job is still listed, so `sync-jobs` still registers it when it is missing, but as a disabled job: it never runs. Set the delta before you delete the job, or the next sync re-creates it enabled. (A job the runner already has keeps its `enabled` across syncs unless `--reset-enabled`, so on a job that exists, disable it in the runner as well.)
- **Removing it for good needs a core change:** delete the entry from core's manifest (and the runnable, if nothing else uses it) in a core release.
- **A legacy job needs none of this.** A runner job that no manifest lists (for example, an old job whose script is no longer on disk) is not re-created by `sync-jobs`, so it can simply be deleted; only a legacy `jobsDir` file that still lists it would bring it back.

## Instance deltas

An instance never copies a core manifest. It adjusts a runnable's manifest (core's or its own) with a delta under `jobs.<id>` in the instance config (see [config](./config.md)):

```json
{
  "jobs": {
    "slack-poll": {
      "schedule": { "freq": "minutely", "interval": 5, "timezone": "UTC" }
    },
    "email-backfill-historical": { "enabled": false },
    "google-drive-sync": {
      "env": { "JR_DB_PATH": "/base/state/runner/runner.sqlite" }
    }
  }
}
```

| Field | Effect |
| --- | --- |
| `enabled`, `timeout_seconds`, `schedule`, `on_failure` | Replace the manifest's value (a schedule wholesale); a delta's `timeout_seconds` or `on_failure` also sets one on a manifest that has none, and `on_failure: null` clears the manifest's back to the runner default. |
| `env` | Merged key by key over the manifest's; the delta wins. |
| `args` | Appended to the manifest's. |
| `config` | The job's settings, a JSON object, read by a runnable with a `configSchema` as `ctx.config`: merged over `jobs.<runnableId>.config`, objects by key while arrays and scalars replace, unlike `args` ([config](./config.md#job-config)); no runner effect. |
| `silo`, `taskFile` | Read by the runnable itself (task-file dispatchers); no runner effect. |
| `extraDirs` | Read by `admin-sweep-orphaned-tmp`: absolute directories it sweeps besides the content and scripts directories ([admin](./admin.md#prerequisites)); no runner effect. |
| `maxUsedPercent` | Read by `admin-check-disk-space`: used space, in percent, at which it fails (default 85; [admin](./admin.md)); no runner effect. |

A delta for an id that is neither a core nor an instance runnable is an error, and so is a delta that sets `enabled`, `schedule`, `timeout_seconds`, `on_failure`, `env` or `args` on a runnable with no manifest (where they would have no effect; give the runnable a manifest instead). The runnable-read fields (`silo`, `taskFile`, `extraDirs`, `maxUsedPercent`, `config`) need no manifest; `config` on a runnable with no `configSchema` is an error too. `src/runnables/manifest.ts` (`readCoreManifests`, `applyDelta`, `effectiveManifests`) and `src/runnables/runnables.ts` (`registeredManifests`) implement this; `jeeves-scripts list --json` prints the effective set ([cli](./cli.md#listing-runnables)). Deltas shape the effective manifests that registration uses. jeeves-runner's `sync-jobs` writes them to new jobs and updates an existing job with every key its effective manifest has, except `enabled` (kept as the runner has it unless `--reset-enabled`); a key the manifest doesn't have stays as it was on the job.

### Failure alerts for data-pipeline jobs

A job alerts on failure only when it has an `on_failure` target, and core can't ship an instance's alert target, so core's manifests set none. Two ways to get alerts:

- **Runner-wide:** set `notifications.defaultOnFailure` in jeeves-runner's config. It applies to every job with no target of its own.
- **One job at a time:** a delta, for example `jeeves-scripts config set jobs.google-drive-sync.on_failure '"C0123456789"' --live`, then `jeeves-runner sync-jobs`.

Cover at least `admin-check-disk-space`, which does nothing but fail, and the data-pipeline jobs: `google-drive-sync`, `google-drive-mirror-folder` and its jobs, `email-poll`, `email-download`, `email-drain-updates`, `slack-poll`, `calendar-poll`, `meetings-extract` and `meetings-fetch-notes`. A job stuck behind a guard (for example `google-drive-sync`'s mass-deletion guard) fails, and alerts, on every run until it is resolved, until jeeves-runner gains streak-aware alerts. The failing run's own output says why: see [google-drive](./google-drive.md#troubleshooting) for the `ENUM-ERROR`, `GUARD` and `firstErr` lines.

## Instance runnables and overrides

An instance adds to core through its plugin, `{root}/jeeves-scripts.plugin.ts`. The CLI imports it in its own process with tsx (no build step) before `run`, `list`, `doctor` and `config check`; a repo without the file has no plugin.

```ts
import { definePlugin, override } from '@karmaniverous/jeeves-scripts-core';
import { z } from 'zod';

import acmeReport from './src/acme/report.js';
import { pollMyWay } from './src/acme/poll.js';

export default definePlugin({
  // Instance runnables: defineRunnable modules, exactly like core's.
  jobs: [acmeReport],
  // Declared replacements of core runnables (R20).
  overrides: [
    override({
      job: 'email-poll', // the core id it replaces
      issue: 'karmaniverous/jeeves-scripts-core#123', // why
      writtenFor: '0.1.0', // the exact core version it was written against
      run: async ({ args }) => {
        await pollMyWay(args);
      },
    }),
  ],
  // Validates the instance's own `local` block in the instance config.
  configSchema: z.object({ reportChannel: z.string() }),
});
```

Registration (plugin load) fails, listing every problem with its id and domain, when:

- a plugin runnable reuses a core id (declare an override instead), or uses a core domain (`admin`, `email`, `x`, ...; instance domains never reuse one), or two plugin runnables share an id;
- an override names no core runnable, or two overrides name the same one.

`defineRunnable` itself already rejects an id that doesn't start with its domain and a dash. `definePlugin` and `override` validate their declarations with Zod and return them frozen; an unknown field (there is no `extensions` field, Decision 50) is an error.

An override runs instead of core's runnable, under core's id and domain, and with core's crash label, crash directory and description; `list` shows its source as `override`. It needs unit tests in the instance repo. `writtenFor` records the exact core version (semver, no range) it was written for, so a core upgrade can review every override whose core has moved on: `doctor` marks each one whose `writtenFor` differs from the installed core as `DRIFT` ([cli](./cli.md#doctor)); it never fails a run.

**Instance config.** Core never reads `local` in the instance config. When the plugin declares a `configSchema`, the CLI parses `local` with it at plugin load (an invalid block fails, naming the config file; `config check` loads the plugin to report it) and runnables read the result with `localConfig`:

```ts
import { localConfig } from '@karmaniverous/jeeves-scripts-core';

import type { configSchema } from '../../local-config.js';

const { reportChannel } = localConfig<typeof configSchema>();
```

`localConfig` throws when no `configSchema` was loaded.

## Changing core

What goes into `@karmaniverous/jeeves-scripts-core`, and how:

- **Prove it in an instance, then hoist it.** Core holds behaviour any instance may use, and a feature enters core only after it has run on an instance. Build it in the instance's `src/` first; once it works on real data, hoist it.
- **A hoisted feature is generic and opt-in:** no instance names, ids, hosts, channels, paths or people in its code, docs, tests or manifests. It does nothing until the instance configures it (an unconfigured runnable logs one skip line and exits 0), and its manifests ship disabled.
- **One-off migrations never ship in core.** A cutover or remediation of one instance's history is a dry-run script in that instance's project archive.
- **Patching OpenClaw's files is not core's job.** Anything that edits OpenClaw's own files belongs in `jeeves install` / `jeeves update` (the `jeeves` package), not in a runnable.
- **Neutral fixtures.** Tests and examples use invented names, never a real client, instance or person.
- **Docs:** TypeDoc runs from the repo root only. Authored docs live in `packages/<pkg>/guides/` and ship with the package: a domain's docs are `guides/<domain>.md`, never `src/<domain>/README.md`.

## Key files

| File | Purpose |
| --- | --- |
| `src/runnables/define-runnable.ts` | `defineRunnable`, `isJobModule`, `JobContext` (`jobId`, `config`) |
| `src/runnables/run-job.ts` | `runJobModule` (`process.argv`, prerequisite, `runScript` with the crash label) and `jobContext` |
| `src/runnables/job-config.ts` | A job's config: `mergeJobConfig`, `parseJobConfig`, the registration pass |
| `src/runnables/job-instances.ts` | Manifest entries that set `runnable`: the registration checks |
| `src/runnables/registry.ts` | `coreJobs`, `coreDomains`, `loadJob` |
| `src/runnables/plugin.ts` | `definePlugin`, `override`, `localConfig` |
| `src/runnables/runnables.ts` | Registration: `buildRunnables`, `readInstanceManifests`, `registeredManifests` |
| `src/cli/load-plugin.ts` | Loads `jeeves-scripts.plugin.ts` with tsx |
| `src/runnables/manifest.ts` | Manifest schema, `readCoreManifests`, `applyDelta`, `effectiveManifests` |
| `src/config/jobs-schema.ts` | The `jobs` delta schema |
| `src/config/schedule-schema.ts` | The schedule schema (the runner's `validateSchedule`) and `scheduleText` |
| `jobs/<domain>.json` | Core's manifests |
