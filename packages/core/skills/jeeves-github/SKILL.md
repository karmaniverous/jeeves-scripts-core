---
name: jeeves-github
description: GitHub pipeline - repo and issue sync, notifications, collaborator invites, gh bot identity and token scopes; debugging GitHub sync.
metadata: { 'openclaw': { 'requires': { 'env': ['JEEVES_SCRIPTS_DIR'] } } }
---

# GitHub

Read [github.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/github.md) for how the GitHub pipeline works: jobs, the repo registry, state and queues, data flow, and the logins and token scopes each job needs ([Token requirements]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/github.md#token-requirements)).

## Prerequisites

The `gh` CLI must hold the instance's bot login and its account login (`gh auth status`). Which `gh` binary, config dir, account and bot user the jobs use is `integrations.gh` in the instance config ([config.md]($JEEVES_SCRIPTS_DIR/node_modules/@karmaniverous/jeeves-scripts-core/guides/config.md)). The jobs act through each login's own token and never change the active login, so don't rely on the active login being the bot.

## Operator rules

- **Use the bot identity** by default, per command: `GH_TOKEN="$(gh auth token --user <botUser>)" gh ...` (PowerShell: set `$env:GH_TOKEN` the same way for that command). Act as another identity only when the operator explicitly asks.
- **Before any GitHub write of your own** (issue, comment, PR, push, review), confirm the acting login with `gh api user --jq .login` under that token. If it isn't the bot, stop and escalate to the operator; don't switch accounts yourself.
- **Never write as the owner's personal account.** If the bot lacks a permission, escalate to the operator rather than falling back to another login.
- **Never print a token.** When a tool needs one in the environment, take it from `gh auth token --user <botUser>` inline at the point of use. A credential step that fails (unreadable file, empty token) stops the command: never fall back to whatever login is active.
- **Authenticate through `gh`**, never by reading its files. A shell without the gateway's `GH_CONFIG_DIR` sees no login; export the same value.
- **Missing or broken login:** escalate to the operator. The login lives in `GH_CONFIG_DIR` (provisioned with the instance); the operator repairs it there (`gh auth login` with `GH_CONFIG_DIR` set), never in the default `gh` profile.
