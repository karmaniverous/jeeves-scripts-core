---
title: Claude
---

# claude/

Files Claude Code transcripts and Claude's records, sent to jeeves-server by the Claude plugin, as JSON files under the instance's Claude root, for the watcher to index. jeeves-server receives each transcript chunk (`jeeves.claude.transcript`, sent with an insider's MCP key) or record (`jeeves.claude.record`, from its `server_record` tool), stamps who sent it and when, and runs `claude-drain` with the event on stdin.

Off by default: without the route block below and `claude.root`, nothing is filed. Add them together.

| Script | Description |
| --- | --- |
| `drain.ts` | Runnable `claude-drain`, event-driven (no manifest): run by jeeves-server's `claude-transcript` and `claude-record` routes. |

## claude-drain

```text
jeeves-scripts run claude-drain [--root <absolute path>]
```

It reads one event on stdin and files it under the Claude root: `claude.root`, or `--root` for this run (so one install can serve a second jeeves-server, each with its own route block and root, and a test can file into a temp folder). A relative `--root` fails the run (exit 1, nothing filed).

- **Refused events.** An event the contract doesn't know (another `type` or `v`, no `identity`, no `receivedAt`, any other field out of shape) is logged on stderr as `[claude-drain] refused: <reason>; nothing filed` and the run exits 0, so the server doesn't retry it. Who sent it and when come only from the server's `identity` and `receivedAt`, never from the body.
- **Unconfigured.** Without `claude.root` (and no `--root`) it logs `[claude-drain] skip: claude.root is not set; nothing filed` and exits 0.
- **Masking.** Values that look like secrets are masked as `[REDACTED:<kind>]` before anything is written under the Claude root: private key blocks, AWS access key ids, GitHub, Slack, Google, OpenAI, Anthropic and Stripe tokens, Slack webhook URLs, JWTs, credentials in URLs, `Authorization` values (after `:`, `=` or `=>`: a quoted value up to the next quote or the end of its string; the credential after `Bearer`, `Basic` or `Token`; another word with a credential of 8 or more characters after it, such as `SSWS 00abc123opaque`, both together; a bare value in a header or as YAML, such as `'Authorization': abc` at the end of a line, where trailing space or a `#` comment may follow (a comment of 8 or more characters is masked with the value). Code that only names `authorization` is left alone: a value that code goes on after, or that ends in `,`, `;`, `)`, `}` or `]`, is kept, though `case 'authorization': break` is masked) and upper-case `.env`-style assignments whose name has a part such as `KEY`, `TOKEN`, `SECRET` or `PASSWORD`. It masks the raw log line before parsing it, so the filed `message` is the log record byte for byte but for the masks, and never inside an attachment's base64 `data` (next to `"type": "base64"`), so an image or document is filed whole. A record's fields are masked the same way. The result line counts masks by kind, never the values.
- **What is kept.** A transcript's `user`, `assistant` and `system` records, with their attachments. Claude Code's bookkeeping records (`api-request-route`, `last-prompt`, `queue-operation`, ...) and its `attachment` records of harness context, including the account's `credential_org`, are dropped.
- **Long lines.** A line too long for one chunk arrives in parts. Each is staged under the state directory, outside the Claude root (which jeeves-server serves and the watcher indexes): `<stateDir>/claude/parts/<root hash>/<participant>/<thread>/<agentId | main>/<offset>/<index>`. A part is a fragment of a line, so it is staged as sent, unmasked; masking runs on the assembled line. The run that finds every part assembles the line, files it and removes the parts. A set of parts that never completed is dropped after 7 days, on the next run under that thread, with `[claude-drain] dropped stale parts of line <agent>/<offset> (<n> of <of>): never assembled, or resent after the line was filed` on stderr. The second case loses nothing: a part that arrives again after its line was filed (a hook resend) starts a set that never completes.
- **Exit.** 0 when it filed, staged, skipped or refused; non-zero only when the filesystem fails, so the server retries.

It prints one JSON result line, for example `{"type":"jeeves.claude.transcript","filed":3,"dropped":2,"masked":{"github":1}}` (with `"staged":"<agent>/<offset>/<index>"` while a line waits for parts). Notes go to stderr.

### What it files

Each record becomes one file, `{ "v": 1, "metadata": { ... }, "message": { ... } }`:

```text
<root>/<participant>/<thread>/<timestamp>-<uuid 8>.json                     a transcript record
<root>/<participant>/<thread>/agent-<agentId>/<timestamp>-<uuid 8>.json     a subagent's record
<root>/<insider>/<thread>/<receivedAt>-record-<recordId 8>.json             a record Claude wrote
```

- `<timestamp>` is the record's own `timestamp` in UTC as `YYYYMMDDTHHMMSSmmmZ`; a record's file uses the server's `receivedAt`. `<uuid 8>` is the first 8 hex characters of the record's `uuid`. Every path segment is sanitised.
- `<participant>` is the insider the server matched to a cloud session's email (`metadata.participantRule: "email"`), else the key's insider (`"key"`). A record is filed under its insider, `participantRule` `"grant"` for a record sent through an OAuth grant and `"key"` for one sent with an MCP key.
- `metadata` also holds the thread, the agent id, the credential (`insider`, `via`, and for a transcript the hook's `keyVia`), the client claim and `receivedAt`. A record's `message` is what Claude wrote: `recordId`, `thread`, `title`, `decided`, `rejected`, `checked` and, when given, `body`, `project` and `cwd`.
- The same record always lands on the same path with the same bytes, so a server retry (which keeps the event's `receivedAt`) or two parallel runs change nothing. Files are written to a temp file and renamed. A chunk the hook sends again, after a missed acknowledgement, is a new event with a new `receivedAt`: it rewrites the same files with that `receivedAt` in their metadata.
- **Names the record can't give.** A kept record without a `uuid` is named by the first 8 hex characters of its line's sha256; one without a `timestamp` by the event's `receivedAt`. A line that isn't a JSON object is filed as `{ "unparsed": "<the line>" }`, named the same way. Each such file is logged on stderr as `[claude-drain] fallback name (<why>): <path>`. A name taken from `receivedAt` differs when the hook sends a chunk again, so such a record can be filed twice.

## Configuration

Set `claude.root` in `jeeves-scripts.json`: an absolute path, no default. It is the same folder as jeeves-server's `claude.transcriptRoot`.

```jsonc
"claude": {
  "root": "/base/content/domains/claude"
}
```

## Event routes

Add these two entries to jeeves-server's `events`, before any broader route (the first matching route wins). jeeves-server substitutes nothing in `cmd`, so write the instance's scripts directory in, and for a second jeeves-server on the same install add `--root <its folder>` after `claude-drain`.

```jsonc
"claude-transcript": {
  "schema": { "type": "object", "required": ["type", "v"], "properties": { "type": { "const": "jeeves.claude.transcript" }, "v": { "const": 1 } } },
  "cmd": "node <scripts dir>/bin/jeeves-scripts.js run claude-drain",
  "timeoutMs": 60000,
  "insiders": true
},
"claude-record": {
  "schema": { "type": "object", "required": ["type", "v"], "properties": { "type": { "const": "jeeves.claude.record" }, "v": { "const": 1 } } },
  "cmd": "node <scripts dir>/bin/jeeves-scripts.js run claude-drain",
  "timeoutMs": 60000,
  "insiders": true
}
```

`timeoutMs` is 60 s, not the server's 30 s default: every `run` pays several seconds of cold start, more under a burst, while the server runs three event commands at once. `insiders: true` lets only an insider's MCP key or OAuth grant match.

## Watcher rule

Add this rule to the instance's watcher `inferenceRules`, with `<claude root>` replaced by `claude.root` (forward slashes). It renders each filed record for embedding and display and tells who spoke:

| `claude_speaker` | When |
| --- | --- |
| `claude` | an `assistant` record, or a record Claude wrote (rendered as "Claude's summary") |
| `tool` | a `user` record whose content is a `tool_result` |
| `human` | `origin.kind: "human"` |
| `agent` | `origin.kind: "peer"` |
| `system` | `origin.kind: "task-notification"`, a `system` record, `isMeta: true` with no origin, or an interruption marker |
| `unknown` | anything else, including an origin it doesn't know and an unparsed line |

It places only what it recognises: Claude Code's log format is internal, so when it changes, the rule changes and the filed records don't. Its facets are prefixed `claude_` (`claude_speaker`, `claude_participant`, `claude_project`, `claude_thread`), so they never merge into an instance's own `participants` or `project`. `claude_project` is a record's `project`, else the record's working directory.

```json
{
  "name": "claude-transcript",
  "description": "Claude Code transcript records and Claude's records, filed by claude-drain",
  "match": {
    "properties": {
      "file": {
        "properties": {
          "path": {
            "type": "string",
            "glob": "<claude root>/**/*.json"
          }
        }
      },
      "json": {
        "type": "object",
        "required": [
          "v",
          "metadata",
          "message"
        ],
        "properties": {
          "v": {
            "const": 1
          }
        }
      }
    }
  },
  "schema": [
    {
      "properties": {
        "claude_speaker": {
          "type": "string",
          "description": "Who spoke: human, claude, tool, agent, system or unknown",
          "uiHint": "select",
          "enum": [
            "human",
            "claude",
            "tool",
            "agent",
            "system",
            "unknown"
          ],
          "set": "{{#if json.message.recordId}}claude{{else if (eq json.message.type \"assistant\")}}claude{{else if (eq json.message.message.content.[0].type \"tool_result\")}}tool{{else if (eq json.message.origin.kind \"human\")}}human{{else if (eq json.message.origin.kind \"peer\")}}agent{{else if (eq json.message.origin.kind \"task-notification\")}}system{{else if (eq json.message.type \"system\")}}system{{else if json.message.origin}}unknown{{else if json.message.isMeta}}system{{else if (eq json.message.message.content.[0].text \"[Request interrupted by user]\")}}system{{else if (eq json.message.message.content.[0].text \"[Request interrupted by user for tool use]\")}}system{{else if (eq json.message.message.content \"[Request interrupted by user]\")}}system{{else}}unknown{{/if}}"
        },
        "claude_participant": {
          "type": "string",
          "description": "The insider the thread is filed under",
          "uiHint": "select",
          "set": "{{json.metadata.participant}}"
        },
        "claude_project": {
          "type": "string",
          "description": "The record's project, else the working directory",
          "set": "{{#if json.message.project}}{{json.message.project}}{{else}}{{json.message.cwd}}{{/if}}"
        },
        "claude_thread": {
          "type": "string",
          "description": "The session id, or the record's thread",
          "set": "{{json.metadata.thread}}"
        }
      }
    }
  ],
  "template": "{{#if message.recordId}}**Claude's summary**: {{{message.title}}}\n\n{{{metadata.participant}}} · {{#if message.project}}{{{message.project}}} · {{/if}}{{{metadata.receivedAt}}}\n\n{{#if message.decided.length}}**Decided:**\n{{#each message.decided}}- {{{this}}}\n{{/each}}\n{{/if}}{{#if message.rejected.length}}**Rejected:**\n{{#each message.rejected}}- {{{this}}}\n{{/each}}\n{{/if}}{{#if message.checked.length}}**Checked:**\n{{#each message.checked}}- {{{this}}}\n{{/each}}\n{{/if}}{{#if message.body}}{{{message.body}}}\n{{/if}}{{else}}**{{{claude_speaker}}}** · {{{metadata.participant}}} · {{#if message.timestamp}}{{{message.timestamp}}}{{else}}{{{metadata.receivedAt}}}{{/if}}\n\n{{#if message.unparsed}}{{{message.unparsed}}}\n{{else if (eq message.type \"system\")}}{{{message.content}}}\n{{else}}{{#each message.message.content}}{{#if (eq type \"text\")}}{{{text}}}\n{{else if (eq type \"thinking\")}}_Reasoning:_ {{{thinking}}}\n{{else if (eq type \"tool_use\")}}_Tool call:_ `{{{name}}}` {{json input}}\n{{else if (eq type \"tool_result\")}}_Tool result:_ {{#each content}}{{{text}}}{{else}}{{{content}}}{{/each}}\n{{else if (eq type \"image\")}}_[image]_\n{{else if (eq type \"document\")}}_[document]_\n{{/if}}{{else}}{{{message.message.content}}}\n{{/each}}{{/if}}{{/if}}"
}
```
