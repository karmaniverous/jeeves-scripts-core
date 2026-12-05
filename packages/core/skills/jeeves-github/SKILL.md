---
name: jeeves-github
description: GitHub pipeline - repo and issue sync, notifications, collaborator invites, gh bot identity and token scopes; debugging GitHub sync.
metadata: { 'openclaw': { 'requires': { 'env': ['JEEVES_SCRIPTS_DIR'] } } }
---

# GitHub

Read [github.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/github.md) for how the GitHub pipeline works: jobs, the repo registry, state and queues, data flow.

## Prerequisites

The `gh` CLI must hold the instance's bot login and its account login (`gh auth status`; see Token requirements below). The jobs never change the active login: each acts through the token of the login it needs (`GH_TOKEN`), so whichever login is active doesn't affect them. Don't rely on the active login being the bot, and never write as it without checking. Which `gh` binary, config dir, account and bot user the jobs use is `integrations.gh` in the instance config ([config.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/config.md)).

## Operator rules

- **Use the bot identity** by default, per command: `GH_TOKEN="$(gh auth token --user <botUser>)" gh ...` (PowerShell: set `$env:GH_TOKEN` the same way for that command). Act as another identity only when the operator explicitly asks.
- **Never print a token.** When a tool needs one in the environment, take it from `gh auth token --user <botUser>` inline at the point of use.
- **Authenticate through `gh`**, never by reading its files. A shell without the gateway's `GH_CONFIG_DIR` sees no login; export the same value.
- **Missing or broken login:** escalate to the operator. The login lives in `GH_CONFIG_DIR` (provisioned with the instance); the operator repairs it there (`gh auth login` with `GH_CONFIG_DIR` set), never in the default `gh` profile.

## Token requirements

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
