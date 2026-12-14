---
name: jeeves-scripts
description: jeeves-scripts instance repo and jeeves-scripts-core - launcher run, jobs/*.json, instance config (config set), instance code, core package rules, core docs.
metadata: { 'openclaw': { 'requires': { 'env': ['JEEVES_SCRIPTS_DIR'] } } }
---

# Jeeves Scripts

The scripts repo (`$JEEVES_SCRIPTS_DIR`) is a thin instance repo. The shared behaviour (every domain: email, Slack, calendar, GitHub, Jira, Linear, X, meetings, token metrics, dispatchers) is `@karmaniverous/jeeves-scripts-core`, pinned at an exact version in the repo's `package.json`. This skill ships in that package, so its links point at the docs for the installed version.

## What lives where

- **Core (the package):** domain code, the `jeeves-scripts` CLI, the config schema, and the docs: [README]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/README.md), [guides/]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/cli.md) (one per domain, plus runbooks).
- **The instance config** (`config.json` in the config directory the repo's `jeeves-scripts.json` points at): every setting of this instance, and nothing else ([config.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/config.md)). State goes to the runner store or the state folder, secrets to the credentials folder; another component's settings are read from that component's own config, never copied here.
- **`jobs/*.json`:** this instance's own manifests, in core's format. Core's runnables are registered in core; the instance adjusts them with `jobs.<id>` deltas in the instance config and never redeclares them ([manifests and deltas]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/runnables.md#manifests)). Give every data-pipeline job an `on_failure` alert ([failure alerts]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/runnables.md#failure-alerts-for-data-pipeline-jobs)).
- **`src/` + `jeeves-scripts.plugin.ts`:** instance-only code: the instance's runnables, its declared overrides of core runnables and its `local` config schema ([runnables.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/runnables.md#instance-runnables-and-overrides)). `jeeves-scripts list` shows what is registered.
- **Who someone is** comes from `people` in the instance config ([config.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/config.md#people)); draft it with `run people-propose`.

## Running runnables

A runnable is anything `run <id>` starts; a job is a runnable registered in jeeves-runner. Every runner job runs the launcher, so it always uses the pinned core:

```bash
node "$JEEVES_SCRIPTS_DIR/bin/jeeves-scripts.js" run <id> [args...]
node "$JEEVES_SCRIPTS_DIR/bin/jeeves-scripts.js" config check
```

`run <id> --help` prints a runnable's usage, flags and effective manifest without running it. Every command, and how `run` resolves an id: [cli.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/cli.md).

## Operator rules

- **Edit the config with `config set` / `config unset`, never by hand and never by a PR** ([config.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/config.md#editing-the-config)): dry run first, then `--live`. Both validate as `config check` does and back the file up. Keys that are only valid together (two new jobs' configs) go in one command as `<path> <value>` pairs, so they are validated and written at once.
- **If `config check` warns that the config is in the instance repo**, tell the operator; moving it is [a runbook]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/config.md#moving-the-config), not something to do unasked.
- **Never put a secret in the instance config** or commit one; the config's secret guard rejects them.
- **Fix shared behaviour in core** (branch, PR, release, bump the pin), never by editing `node_modules` or copying core code into `src/`. What core accepts, and how a feature gets there: [Changing core]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/runnables.md#changing-core).
- **Per-instance values are the operator's call:** accounts, channels, schedules. Ask; don't copy another instance's values.
- **The docs for the installed core** are under `$JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/`, one per domain.
- **The Skill Workshop review (`admin-review-skill-proposals`) never applies, rejects or edits a proposal**; it only reports. Act on an operator's answer to its post ("apply all except #5") only as [admin.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/admin.md#skill-workshop-review) says ("Answering the post"): resolve each number to exactly one pending proposal before any `skill_workshop` call, else ask. Applying a **hoist** means its meanwhile action here plus opening the hoist on its target package.
- **`JEEVES_SCRIPTS_DIR`** is set for these skills by `jeeves-scripts skills install`. If it is empty or wrong, run `node <repo>/bin/jeeves-scripts.js skills status` (from the instance repo) and tell the operator.

## Domain skills

`jeeves-email`, `jeeves-slack`, `jeeves-calendar`, `jeeves-github`, `jeeves-jira`, `jeeves-linear`, `jeeves-x`, `jeeves-token-metrics`, `jeeves-daily-briefings`, `jeeves-standing-meetings`, `jeeves-dates`, `jeeves-channel-status-recap`, `jeeves-punch-list`, `jeeves-pdf`, `jeeves-transcripts`.
