---
title: GitHub
---

# github/

GitHub repo sync, issue sync, notification monitoring, collaborator management, and cross-repo file and ruleset sync.

## Scripts

| Script | Description |
| --- | --- |
| `build-registry.ts` | Enumerates all accessible GitHub repos (with push access) and external org repos, builds a JSON registry with metadata and social policy classification |
| `sync-repos.ts` | Shallow-clones or pulls tracked repos in round-robin batches (15 per run) via runner state_items |
| `sync-issues.ts` | Fetches issues for tracked repos in round-robin batches (10 per run), stores as JSON with diff history via fast-json-patch |
| `poll-collabs.ts` | Polls repos and pending invitations, enqueues items needing bot access to the `gh-collabs` queue |
| `drain-collabs.ts` | Dequeues collaborator operations — adds bot as collaborator and accepts invitations |
| `watch.ts` | Polls GitHub notifications for both primary account and bot user, detects important/stale items, enqueues escalations |
| `sync-files.ts` | Keeps configured files, and an optional ruleset, identical across the repos of configured owners ([below](#cross-repo-file-and-ruleset-sync)); off until an instance configures and enables it |

## Data Flow

```mermaid
flowchart LR
  build-registry --> registry["GITHUB_REGISTRY_PATH<br/>(registry.json)"]
  registry --> sync-repos["sync-repos<br/>(clone/pull)"]
  registry --> sync-issues["sync-issues<br/>(fetch issues)"]
  sync-repos --> clones["silo-routed<br/>repo clones"]
  sync-issues --> issues["per-issue JSON<br/>with patch history"]

  poll-collabs --> queue["gh-collabs queue"]
  queue --> drain-collabs["drain-collabs<br/>(add collaborator /<br/>accept invitation)"]

  watch --> state["notification state"]
  state --> escalation["escalation queue<br/>(review requests,<br/>mentions, stale items)"]
```

- **build-registry** runs daily, enumerating repos via GitHub API and writing the registry file. An external scope it fails to list is logged; one that failed temporarily (an HTTP 5xx, a network error, or a rate limit, which GitHub answers with a 403 or 429) is also recorded in the registry's `failedScopes`.
- **sync-repos** and **sync-issues** read the registry and process repos in round-robin order, prioritizing least-recently-synced. Each run first brings the tracked items in step with the registry: unarchived repos new to it are added, and items no longer in it as an unarchived repo (deleted, renamed, archived or out of reach) are dropped (`[repo-sync] dropping <owner/repo> (no longer in the registry)`), so they stop failing every pass (#81). Two guards keep a bad registry from pruning what is still there: a registry with no unarchived repo (missing, unreadable, or built during an outage) prunes nothing (`registry lists no repos; not pruning`), and an item whose owner is in the registry's `failedScopes` (an external scope a temporary failure kept **build-registry** from listing this time, so its repos are missing for now) is kept (`keeping <owner/repo>: <owner> could not be listed this time`). A scope that answers with a real error (a deleted org's 404, an SSO block's 403) is not recorded, so its repos are pruned. No age limit applies: a stale registry still lists the older repos, so it prunes less, not more. No per-run cap either: with these guards, what is dropped is what the registry reports gone, and a cap would only keep those failing for more runs. Dropping an item only stops its sync: the mirror or issue archive on disk stays, and a repo that returns to the registry is tracked again on the next run.
- **sync-repos** keeps each mirror on the repo's current default branch (from the registry): when it changed, the single-branch clone's refspec is switched and the fetch names its destination ref, so `origin/<branch>` always exists. A mirror that still can't be updated is cloned afresh into `repo.fresh` beside it and swapped in, leaving `.meta/` alone; if the swap fails the old mirror stays in place, and any `repo.fresh` or `repo.old` left behind is removed on the next sync. A repo that fails even so is recorded (`lastError`) and the run fails after the batch (#48). A repo with no branch yet (newly created, nothing pushed) has nothing to clone: before a first clone, `git ls-remote --heads` checks for one, and a repo without any is skipped (`[repo-sync] skip <owner/repo>: empty repository`, recorded as `skipped` with no `lastError`), not counted as a failure; it is cloned on the first pass after a branch exists (#90). Mirrors are reference copies: nothing is committed in them.
- **sync-issues** maintains change history using JSON patches (up to 50 history entries per issue).
- **poll-collabs** / **drain-collabs** manage bot access across repos, acting as the primary account or the bot user as each step needs.
- **watch** tracks notification state per user and detects important reasons (review_requested, mention, etc.).
- **sync-files** reads its files from the instance repo and writes them to GitHub through the Contents and Rulesets APIs; it uses no registry and no local clones.

## State and Queues

| Where | What |
| --- | --- |
| `GITHUB_REGISTRY_PATH` (`{CONTENT_DIR}/github/registry.json`) | Repo registry written by `build-registry`; the repos the sync jobs track |
| Runner state items `github` / `repos-sync`, `github` / `issues-sync` | Per-repo round-robin state (least recently synced first) |
| Runner state `github`, key `watch-<user>` | Notification cursor per user |
| Runner state `gh-collabs`, key `poll-state` | `poll-collabs` progress |
| Queue `gh-collabs` | Collaborator additions / invitation acceptances for `drain-collabs` |
| Queue `github-escalations` | Important or stale notifications found by `watch` |
| Runner state `github-sync-files`, key `last-run` | ISO time of the last `sync-files` run with no failure |

## Prerequisites

- `GH_ACCOUNT` (primary account) and `GH_BOT_USER` (bot) from `integrations.gh.account` / `integrations.gh.botUser` in the instance config; both default to empty. `gh` must hold a login for each. A job never changes the shared active login (`gh auth switch`): to act as a login it reads that login's stored token (`gh auth token --user <login>`) and sets `GH_TOKEN` for its own `gh` and `git` child processes (`actAs`), so jobs acting as different logins can run at the same time without switching the account out from under each other (#90). Git reaches private repos over HTTPS with the same token: `actAs` also sets git's environment config (`GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n`, git 2.31 or later) to clear any github.com credential helper the host configured and use `gh auth git-credential` instead, so no other stored credential, for another account, is ever used. It then checks that `gh api user` reports that login (case-insensitive, `verifyActingAccount`): a missing token or any other login fails the run (`GhAccountMismatchError`) before the next `gh` call, so nothing is read or written as the wrong account (#59). A GitHub outage during that check (an HTTP 5xx or a network error) is tried 3 times, 5 s and 10 s apart, and a lasting one fails the run as `GhUnavailableError: GitHub unavailable while checking the gh login for "<login>" ...`, never as a mismatch. drain-collabs fails the queue item it was on and queues it again. The jobs don't check a token's scopes up front (GitHub reports scopes only for classic tokens, `X-OAuth-Scopes`). A missing scope shows up in two ways. A call that needs it (adding a collaborator, accepting an invitation, writing a file) fails with the API's own 403, or a 404 on a private repo, since GitHub hides private resources a token can't reach; a 404 there doesn't mean the repo is gone. But a listing quietly returns less: without `repo`, `/user/repos` and `/orgs/<org>/repos` list only public repos; without `read:org`, an org's private repos are left out; a fine-grained token lists only the repos it was granted. **build-registry** then writes a registry without those repos and the syncs prune them, with no error anywhere, so check the token's scopes ([Token requirements](#token-requirements) lists what each login needs) whenever private repos go missing from the registry.
- `GH_CONFIG_DIR` (`integrations.gh.configDir`, default `{configDir}/gh-cli`, where `paths.configDir` defaults to `{baseDir}/config`; the `GH_CONFIG_DIR` environment variable wins): every GitHub script sets the `GH_CONFIG_DIR` environment variable to it (`setupGhConfig()`) before calling `gh`, so the logins must live there. The jobs skip (`[skip]`, exit 0) when the directory does not exist; `build-registry` also skips when `GH_ACCOUNT` is empty.
- `GH_BIN` (`gh`, resolved through `PATH`).
- `git` 2.31 or later on `PATH`. The jobs point git's github.com credential helper at gh through git's environment config (`GIT_CONFIG_COUNT`), which older git ignores: it would fall back to whatever helper the host configured, possibly holding another account's credential.
- The sync jobs only process repos in the registry, so `github-build-registry` must have run.

### Token requirements

The jobs reach GitHub through `gh`, as two logins in `GH_CONFIG_DIR` (`integrations.gh`), each job acting through the token of the login it needs (`gh auth token --user`, never `gh auth switch`) and checking it:

- `integrations.gh.account`: the account whose repos the instance syncs. `github-build-registry`, `github-sync-repos` and `github-sync-issues` run as it; `github-poll-collabs` lists its repos and `github-drain-collabs` adds the bot to them; `github-watch` reads its notifications.
- `integrations.gh.botUser`: the bot. `github-watch` reads its notifications; `github-poll-collabs` and `github-drain-collabs` list and accept its repository invitations.

**Both need a classic PAT.** Fine-grained tokens can't do what the jobs need: GitHub offers neither the notifications API (`github-watch`, both logins) nor accepting a repository invitation (`PATCH /user/repository_invitations/{id}`, the bot) to fine-grained tokens.

- **Account:** scopes `repo` (private repos and their clones, issue search, notifications, adding collaborators, which also needs admin rights on the repo) and `read:org` (`github-build-registry` lists the repos of its orgs).
- **Bot:** scope `repo` (invitations, notifications, and the repos it works in).
- **`github-sync-files`** (off unless the instance enables it) writes as `jobs['github-sync-files'].account`, by default the bot. That login needs, on every targeted owner's repos, write access to contents (scope `repo`, and push rights on each repo) and, when a `ruleset` is configured, rulesets admin (admin rights on each repo, or org admin for an org's repos). A `user` owner is the account itself, so it owns those repos. Branches that only accept changes through a pull request are skipped as `protected`, not overridden. When any `files[].target` is under `.github/workflows/`, that login also needs `workflow` (GitHub refuses the write without it).
- **Add `workflow`** to a login that pushes changes to `.github/workflows/`: `github-sync-files` with a workflow target (above), or e.g. PRs the bot opens. No other job does.
- **Creating repos** (e.g. an instance's scripts remote) also needs repo-creation rights in the org.
- A tool that wants `GH_TOKEN` takes it inline from `gh auth token --user <botUser>`: plain `gh auth token` gives whichever login happens to be active. Never print or log it.

All entries in core's manifest `jobs/github.json` carry a non-null `prerequisite` (GitHub CLI auth).

| Job                     | Schedule                            |
| ----------------------- | ----------------------------------- |
| `github-build-registry` | Daily at 02:13 UTC                  |
| `github-sync-repos`     | Every 19 min                        |
| `github-sync-issues`    | Every 23 min                        |
| `github-watch`          | Every 29 min                        |
| `github-poll-collabs`   | Daily at 03:07 UTC                  |
| `github-drain-collabs`  | Every 31 min                        |
| `github-sync-files`     | Daily at 04:30 UTC (ships disabled) |

## Cross-repo file and ruleset sync

`github-sync-files` (`sync-files.ts`) keeps one or more files, and optionally a repository ruleset, identical across every non-archived repo of one or more GitHub owners (users or orgs). It writes straight to each repo's default branch through the Contents API (no clone, no pull request). Its manifest ships `enabled: false`.

### Configuration

Four optional fields on its own job delta, `jobs['github-sync-files']` in the instance config, validated by `config check` (an invalid value fails the check and the run):

```json
{
  "jobs": {
    "github-sync-files": {
      "files": [
        {
          "source": "github/copilot-instructions.md",
          "target": ".github/copilot-instructions.md"
        }
      ],
      "owners": [
        { "owner": "example-bot", "type": "user" },
        {
          "owner": "example-org",
          "type": "org",
          "ruleset": false,
          "exclude": ["example-org/*-archive"]
        }
      ],
      "account": "example-bot",
      "ruleset": {
        "name": "PR Review",
        "target": "branch",
        "enforcement": "active",
        "conditions": {
          "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] }
        },
        "rules": [
          {
            "type": "copilot_code_review",
            "parameters": { "review_on_push": true }
          }
        ],
        "bypass_actors": []
      }
    }
  }
}
```

| Key | Meaning |
| --- | --- |
| `files[]` | `source`: the content, a path relative to the instance repo root (`paths.scriptsDir`): not empty, no leading `/` or `\`, no drive letter, no `..` segment (the same rule as a library mirror's `subdir`), so `config check` refuses anything else. `target`: the path written in each repo (not empty, no leading `/`). Every source is read before any `gh` call; a missing one, or one that resolves outside the instance root (through a symlink, say), fails the run. Content is the instance's own and is written as is, byte for byte. A `target` under `.github/workflows/` needs the `workflow` scope on the acting login (`jeeves-github` skill). |
| `owners[]` | `owner`: the login. `type`: `user` syncs the acting account's own repos: GitHub lists only the authenticated user's repos (`/user/repos`), so a `user` owner must be `account` (any other is recorded as that owner's failure, and the error says why; to sync another user's repos, run as that user); `org` syncs `/orgs/<owner>/repos`. `ruleset`: apply the top-level `ruleset` to this owner's repos (default `true`; no effect without one). `include` / `exclude`: glob patterns matched against `full_name` (`owner/repo`, case-insensitive); with `include`, only matching repos are synced; `exclude` leaves matches out. Archived repos are never synced. |
| `account` | The `gh` login that writes. Default `integrations.gh.botUser`; with neither, the run fails. |
| `ruleset` | A ruleset as the Rulesets API takes it: `name`, `target`, `enforcement`, `rules[]` (each with a `type`), other keys passed through. |

With `files` or `owners` unset or empty the run logs `[skip] jobs['github-sync-files'].files/owners is not configured` and exits 0 without calling `gh`.

### Dry run and `--live`

Without `--live` the run logs `[github-sync-files] DRY RUN: pass --live to write`, reads everything, logs each ruleset and file it would create or update once (`[file] would create <target> in <owner/repo>`, `[ruleset] would create for <owner/repo>`), and writes nothing. Its summary labels those counts as what it would do: `done: rulesets would-created=N failed=N files would-created=N would-updated=N skipped=N protected=N failed=N`. `skipped` keeps its name: a file that already matches is skipped either way. `protected` and `failed` keep theirs but are always 0 on a dry run, since only a write can be refused: a file on a default branch that accepts only pull requests counts as `would-created` or `would-updated` on a dry run and as `protected` on a live run (#80). A file that can't be read (any error but a 404) still fails its repo and the run on a dry run; it shows in the run's error, not in the `failed` counts. Review a dry run (`jeeves-scripts run github-sync-files`), then enable the job with a delta: `"enabled": true, "args": ["--live"]`.

### The acting account

The run acts as the account through its own token (`actAs`, as every GitHub job does; see Prerequisites) and never changes the active `gh` login. When `gh` holds no token for the account it fails with `github-sync-files: no stored gh login for "<account>": <why>; not writing to any repo`; when the token acts as any other login, with `github-sync-files: acting gh login is "<got>", expected "<account>"; not writing to any repo`; when the acting login can't be read, the same way with `acting gh login unknown, expected "<account>": <why>`; and when GitHub stays unavailable, as `GhUnavailableError` with the same suffix. Each happens before listing or writing anything. The account needs the token scopes in the `jeeves-github` skill.

### Each repo

For each owner in order, the run lists its repos (100 a page until a short page) and, for each repo:

1. **Ruleset** (when configured and the owner wants it): `GET /repos/<repo>/rulesets`. A failed call is logged as `rulesets API unavailable`; a ruleset with the configured `name` is left alone; otherwise the ruleset is created (`POST`).
2. **Each file:** `GET /repos/<repo>/contents/<target>?ref=<default branch>`. The file's `sha` there is compared with the git blob SHA of the source (`sha1` of `blob <length>\0<bytes>`), so a file over 1 MB, which the Contents API returns without `content`, compares too. Identical: skipped. Different, or missing (HTTP 404 only): written with `PUT` (with the current `sha` when updating), counted `created` or `updated`. Any other failed read (a 403, a rate limit, a 5xx) fails that repo; the file is never written blind. A refusal with HTTP 409 naming a pull request (the branch only accepts changes through a PR) is counted `protected`, not a failure.

A failed listing, a refused ruleset create, a failed read or write, or any error inside one repo is logged and recorded, and the run goes on to the next repo or owner. At the end a live run logs `[github-sync-files] done: rulesets created=N failed=N files created=N updated=N skipped=N protected=N failed=N` (a dry run, `would-created` and `would-updated`). With no failure it records `last-run` in runner state `github-sync-files`; with any, it fails with one error naming every failure (`github-sync-files: N failure(s); last-run not recorded: ...`) and leaves `last-run` alone. A repeat run with nothing changed writes nothing and records `last-run`.

## Key Files

| File | Purpose |
| --- | --- |
| `../lib/gh.ts` | GitHub CLI wrappers — `gh()`, `ghJson()`, `ghApi()`, `setupGhConfig()` |
| `../config/silo-router.ts` | `getBasePathForGitHubOrg()` for org-based output routing (see [silos](./config.md#silos) for the `siloRouting` schema) |
| `lib/file-sync.ts`, `lib/file-sync-tally.ts`, `lib/file-sources.ts` | `sync-files`: repo listing with globs, ruleset create, file writes compared by git blob SHA; the counts and summary line; reading `files[].source` inside the instance root |
| `../config/github-sync-files-schema.ts` | `githubSyncFileSchema`, `githubSyncOwnerSchema`, `githubRulesetSchema` (the `sync-files` delta fields) |
| `../lib/constants.ts` | `constants()`: `GH_*` from `integrations.gh` in the instance config; `GITHUB_DIR`, `GITHUB_REGISTRY_PATH` under `paths.contentDir` |
