---
title: Token Metrics Runbook
---

# Token Metrics Operational Runbook

## How the Pipeline Works

The token metrics pipeline has three stages:

### 1. Collection (`collect-token-metrics.ts`)

Runs every 97 minutes (a jeeves-runner schedule). Scans two data sources:

- **OpenClaw gateway transcripts** — JSONL files in `~/.openclaw/agents/main/sessions/`
- **Claude Code project sessions** — JSONL files under `~/.claude/projects/`

For each file, the collector:

1. Reads from the last byte-offset cursor (resumes mid-file).
2. Parses usage records (token counts per model per message).
3. Discards records in the current (incomplete) UTC hour.
4. Computes costs from the rate card (ignores per-message costs from the provider).
5. Merges usage into in-memory hourly buckets keyed by `{hour, channel, model}`.
6. Flushes buckets to disk with **merge-into** semantics — new data is added to any existing bucket file for the same hour.
7. Saves cursor state (byte offsets + last-processed timestamps) in runner SQLite.

If the collector encounters a provider model not in the rate card, it **refuses to write any buckets** and triggers a rate card refresh job. Internal `openclaw/…` and `clawdbot/…` ids never block it: they are priced at zero ([below](#how-to-add-new-models-to-the-rate-card)).

If `SESSIONS_DIR` is missing or holds no transcript files (OpenClaw 2026.9+ moved transcripts into its agent SQLite store), the collector logs a warning, skips OpenClaw sources, keeps collecting Claude Code, and exits 0.

### 2. Bucket Files (on-disk format)

Each bucket file is a JSON file at:

```
/base/state/jeeves-runner/token-metrics/{YYYY}/{MM}/{YYYY-MM-DDTHH}.json
```

Schema:

```json
{
  "hour": "2026-06-01T14",
  "channels": {
    "slack:channel:C12345": {
      "models": {
        "anthropic/claude-sonnet-4-6": {
          "input": { "count": 50000, "cost": 0.15 },
          "output": { "count": 12000, "cost": 0.06 },
          "cacheRead": { "count": 80000, "cost": 0.024 },
          "cacheWrite": { "count": 5000, "cost": 0.01875 }
        }
      }
    }
  }
}
```

Bucket files are **immutable once the hour closes** — the collector only writes to completed hours. The `flushBuckets` function deep-merges new data into existing bucket files (additive, never replaces).

### 3. Query (`getTokenMetrics`, `admin-report-token-metrics`)

Reads bucket files for a time range and aggregates into a `Costs` report with:

- Per-channel cost breakdown with per-model sub-breakdown
- Global per-model cost breakdown
- Rate card reference data

Run the report (JSON on stdout; [admin.md](./admin.md#querying-costs)):

```bash
node "$JEEVES_SCRIPTS_DIR/bin/jeeves-scripts.js" run admin-report-token-metrics --from 2026-06-01 --to 2026-06-03
```

## OpenClaw 2026.9+: agent SQLite source

When `~/.openclaw/agents/main/agent/openclaw-agent.sqlite` exists, the collector reads OpenClaw usage from it instead of `SESSIONS_DIR`:

- The DB is opened **read-only** (one read transaction, busy timeout). Nothing is ever written to it.
- The reader is pinned to the schema versions it knows (`PRAGMA user_version`, currently **23**, **24** (OpenClaw 2026.9.33), **42** (OpenClaw 2026.11.34) and **48** (OpenClaw 2026.12.23)). Any other version makes the collector **exit non-zero** with `expected user_version 23, 24, 42 or 48, found N`. It never guesses.
- Schema-23 knowledge lives in `src/admin/lib/openclaw-db/schema-v23.ts` (payload decoding in `schema-v23-payloads.ts`): hot `transcript_events` rows (`event_json` or checksummed zstd `event_zstd`), cold archives (`sessions/cold/*.jsonl.zst` or blob, sha256-verified) and deleted/reset archives (sha256-verified). Legacy `*.jsonl.reset.*` / `*.jsonl.deleted.*` files left in `SESSIONS_DIR` by the migration are read too (`legacy-archives.ts`).
- Schemas 24, 42 and 48 reuse the schema-23 reader. 24 only adds fields token metrics doesn't read. 42 (`schema-v42.ts`) stores archived transcripts differently: their `transcript_events` rows stay, most without their text, and a large transcript is split into chunks (`session_transcript_cold_archive_chunks`), each sha256-verified, as is the list of chunks. 48 has the tables of 42; new in it are the calls that summarize a long chat, which are counted like any other. Counts and cursors carry over an upgrade: nothing needs to be regenerated.
- Each deleted/reset archive **generation** (`session_transcript_archives` is keyed `(session_id, generation)`, seq restarting at 0) is its own transcript with its own cursor (`session:<id>#<generation>`); generations are never merged by seq. An archive continues from the live `session:<id>` cursor it was archived from (matched by the generation stamped in that cursor, from `transcript_rewrite_watermarks`), so usage already counted live is not counted again. A fully read archive (or legacy archive file) is marked `complete` in the cursor and not re-read on later runs.
- The DB reader (and `node:sqlite`) is imported only when the agent DB exists. Core requires Node >=24.22.2, which always has `node:sqlite`.
- Channel keys come from the session's **recorded metadata** (`channel-from-meta.ts`, names loaded by `schema-v23-meta.ts`): the session key (`session_windows`, or `session_transcript_archives` for deleted/reset sessions), plus names from `session_nodes` (`groupChannel`, `displayName`, `delivery.origin.label`, `label`, parent session) and `conversations`. This gives `slack:channel:#name` (or the upper-case channel id when no name is recorded), `slack:dm:<person>`, `cron:<label>`, `telegram:<kind>:<name>` and `main` (an agent's main session, `agent:<id>:main`).
- **Subagents roll up to the channel that spawned them** (`subagent-rollup.ts`). The parent chain (`session_nodes.parent_session_key` / `spawnedBy`) is followed transitively to the root: a Slack channel/DM, Telegram or cron root gets the subagent's usage. Under a non-channel root (`agent:main:main`, recovered; the main session's own turns are `main`, its subagents are not) the topmost subagent names the bucket: runner workers (label `worker-<job>`, the first 8 characters of the job id) become `runner:<job>`, other subagents keep `subagent:label:<label>` (`meta-<phase>` for meta labels). If the chain can't be resolved (no linkage, a deleted subagent parent, a cycle), the subagent keeps its own label-based name. A deleted Slack parent still resolves from its session key.
- The legacy `detectChannel` text rules (first 50 events) are used only when metadata is absent or doesn't identify the channel, e.g. recovered sessions and legacy archive files (no longer `agent:main:main`, which is `main`). 2026.9 injects runtime-context text into transcripts, which those rules used to misread (`slack:dm:<name>-approved-executables-…`), so the DM rule now stops at the end of the line. Every key has its whitespace collapsed and trailing punctuation stripped (no more `subagent:repo:…/jeeves-tools.`).
- Slack DMs whose session recorded no counterpart name (`slack:dm:<USERID>`) are named from `slack-dm-names.json` (beside the buckets), then the Slack user cache (`{stateDir}/slack/users.json`, read-only), then the gateway `message` tool (`member-info`); a looked-up name is cached. If nothing resolves the id key is kept.
- Bucket files keep exactly the same format.
- The cursor is `(transcript, seq)`, stored in runner state under `cursors-openclaw-db`. Usage in the still-open hour stops that transcript's cursor, so it's counted on a later run and never dropped. Nothing is counted twice.
- With **no stored DB cursor**, the collector first checks whether OpenClaw usage was ever counted on this host (`fresh-openclaw-history.ts`). It was if the legacy JSONL cursor (`cursors`) has an entry, or if any bucket file (or `.backup-*` copy) under `{YYYY}/{MM}/` has a channel other than a Claude Code `cc:` channel. A bucket that can't be read, or has no `channels` object, counts too, to stay safe. The check stops at the first such bucket, and runs only when there's no DB cursor, so a host that already has one never scans its buckets.
  - **Never counted (fresh instance):** the collector logs one line, starts the DB cursor empty and counts OpenClaw's whole history once. This is correct because nothing was counted before, and cheap because a new instance has little history. The cursor is saved after the flush, as usual. No manual bootstrap is needed.
  - **Counted (upgraded host):** the collector refuses to collect OpenClaw usage and exits non-zero, because counting from zero would double count history. Bootstrap it with `run admin-regenerate-token-metrics --from <upgrade hour>` (below). Claude Code collection still runs.

### Regenerate

```bash
# this instance's OpenClaw 2026.9 upgrade hour (required for live runs; no default)
# PowerShell: $env:OPENCLAW_UPGRADE_CUTOFF = '<YYYY-MM-DDTHH:00:00Z>'
export OPENCLAW_UPGRADE_CUTOFF=<YYYY-MM-DDTHH:00:00Z>
# scratch (never touches runner state or the live store; point TOKEN_METRICS_DIR at a dir holding a copied token-rates.json)
node bin/jeeves-scripts.js run admin-regenerate-token-metrics --from <ISO hour> --out /tmp/regen
# live: rebuild [from, last closed hour), back up + replace buckets, REPLACE the DB cursor (bootstrap / full rebuild)
node bin/jeeves-scripts.js run admin-regenerate-token-metrics --from "$OPENCLAW_UPGRADE_CUTOFF" --dry-run
node bin/jeeves-scripts.js run admin-regenerate-token-metrics --from "$OPENCLAW_UPGRADE_CUTOFF"
# live: rebuild a closed range from already-counted events (OpenClaw seq <= DB cursor,
# Claude Code bytes before the CC cursor); DB and CC cursors untouched
node bin/jeeves-scripts.js run admin-regenerate-token-metrics --from <ISO hour> --to <ISO hour>
```

Pause the `admin-collect-token-metrics` job while a live regeneration runs.

Don't regenerate live where OpenClaw 2026.12 has `session.maintenance.coldStorage.detachArchivedAfterDays` set, for hours older than that: those chats have left the database (their files are `sessions/cold/detached-*.json` and the archives that these name), so the new buckets would be lower than the ones they replace. The setting is off by default, and the hourly collector isn't affected.

`OPENCLAW_UPGRADE_CUTOFF` is a per-instance environment variable with **no default**: the first UTC hour this instance ran OpenClaw 2026.9+ (ISO 8601). An instance that never ran an earlier OpenClaw uses its first hour of usage. It is read only by live regenerations (including `--dry-run`):

- Unset or not a date: the run is **refused** with a message naming the variable, even with `--allow-pre-upgrade`.
- `--from` earlier than it: **refused**, because pre-upgrade hours were counted by the JSONL collector and are never rewritten. `--allow-pre-upgrade` overrides this check only; use it only with owner approval.
- Scratch runs (`--out`) cannot rewrite history, so they ignore the cutoff entirely: no variable and no `--allow-pre-upgrade` are needed to scan pre-upgrade hours into a scratch directory. That holds because an `--out` that resolves to `TOKEN_METRICS_DIR` (the same path, or reached through a symlink) is refused before anything is scanned, and an `--out` already holding buckets in the range is refused too.

The hourly collector and the reports never read it.

### Switching a host to the DB reader

This is only for hosts **upgraded** to 2026.9 that already have token-metrics history. A fresh instance starts its DB cursor automatically (above).

1. Find the 2026.9 upgrade time: the OpenClaw package install time, `schema_meta.updated_at` for `meta_key = 'primary'`, or `openclaw.json.pre-*` backups.
2. Pick `--from` = the upgrade hour (floor to the hour), and set the `OPENCLAW_UPGRADE_CUTOFF` environment variable to it. The JSONL collector wrote every bucket before that hour.
3. Run a scratch regeneration (`--out`) from a few days before the upgrade, and compare pre-upgrade days with the live store by day × channel × model. OpenClaw deletes transcripts, and the JSONL collector dropped open-hour usage, so pre-upgrade days can legitimately differ. Understand every difference before continuing.
4. Dry-run, then run the live regeneration from the upgrade hour. This bootstraps the cursor.

### Future schema changes (upgrade runbook step)

When OpenClaw bumps the agent schema, the collector exits non-zero naming the expected and found versions. Then:

1. Add `src/admin/lib/openclaw-db/schema-vNN.ts` **beside** `schema-v23.ts` (don't edit v23). Implement the same `OpenClawDbSchema` contract and register it in `open-agent-db.ts`.
2. Where the reader changes, add tests for what changed, on a fixture with the real vNN DDL. A schema that reuses a reader needs none. Look for new kinds of events that carry usage, too: the tables don't show them.
3. Verify the overlap: scratch-regenerate from before the schema upgrade and compare pre-upgrade days with the live store. They must match, apart from explained differences.
4. Regenerate the live store from the schema-upgrade hour (dry run first). The cursor is keyed by transcript and seq, so if vNN keeps seq numbering, the existing cursor stays valid. If it doesn't, the full rebuild replaces it.

## How to Safely Rebuild Buckets

Use `admin-regenerate-token-metrics` (above) when bucket data needs correction (e.g. after a rate card fix, a collector bug or corrupted bucket files): dry run first, then a scratch `--out` run to compare, then live. It backs up the buckets it replaces (`.backup-{timestamp}.json`) and never touches hours outside the range.

Core has no rebuild for hosts still on legacy JSONL transcripts only (pre-2026.9, no agent DB); that one-off recalculation was instance remediation and is not shipped (Decision 36).

## What NOT to Do

- **Never delete bucket files manually** outside the transcript window. The collector won't regenerate hours it has already processed unless cursors are also reset. Use `admin-regenerate-token-metrics` instead.
- **Never reset cursors by hand.** Resetting cursors without deleting the corresponding bucket files causes double-counting (merge-into semantics add to existing data).
- **Never edit bucket files by hand.** The merge-into semantics assume buckets are internally consistent. Manual edits can corrupt aggregation.
- **Never delete cursor state from runner SQLite directly.** This forces a full rescan of all transcript files, which will double-count every hour that already has bucket files on disk.

## How `pruneAfter` / `maxEntries` Interact with Data Retention

The bucket file layout is partitioned by `{YYYY}/{MM}/`. There is no automatic pruning built into the collector or query layer — bucket files persist indefinitely unless manually removed.

If you need to implement data retention:

- **Delete old month directories** (e.g., `rm -rf /base/state/jeeves-runner/token-metrics/2025/`) to free disk space. This is safe because the collector never writes to hours in the past.
- **Cursor state does not need pruning** — cursors for deleted/rotated transcript files are inert (the file check skips them).
- **pruneAfter** and **maxEntries** are runner-level settings for job state management, not token metrics settings. They control how long runner job execution history is retained, not bucket data.

## How to Add New Models to the Rate Card

The rate card lives at `/base/state/jeeves-runner/token-metrics/token-rates.json`.

### Seed on fresh instances

The template ships a seed card at `config/token-rates.seed.json` (default instance models plus delivery-mirror at 0, `source` starts with `SEED <date>`). `admin-refresh-token-rates` and `admin-collect-token-metrics` copy it into place (creating the directory) **only when no rate card exists**. An existing card is never overwritten, even if it is invalid. Seeding is atomic: the validated seed is written to a temp file in the same directory and hard-linked into place, so readers never see a partial card and a concurrently created card is never clobbered.

### Failure reporting

`admin-refresh-token-rates` validates the card before fetching and again after writing. It exits non-zero (the runner records an error) if:

- the card is missing and can't be seeded, or is unreadable or invalid (bad JSON, missing rate category, no models);
- any provider model on the card (other than `manual` entries, below), or any pending model, can't be priced: OpenRouter returns 404, a Bedrock model can't be found in the AWS Price List (see [Bedrock](#bedrock)), the request fails, or the fetch time budget runs out. Everything that _could_ be priced is still written first, so one bad model never blocks the rest;
- the card is invalid after writing.

`admin-refresh-token-rates --dry-run` fetches and prints the changes without seeding, writing the card, or touching the pending file.

### Automatic (recommended)

The `refresh-token-rates.ts` job runs daily at 05:37 UTC (`timeout_seconds` 120). It is a plain script with no LLM session: for each model on the card it reads base-tier prices: Bedrock models from the AWS Price List (see [Bedrock](#bedrock)), every other model from the public OpenRouter model endpoint, `GET https://openrouter.ai/api/v1/model/<provider>/<model>` (no auth), converts per-token USD to $/MTok, and writes any changed rates atomically in one write (advancing `updatedAt` and appending a dated note to `source`).

- **Base tier only.** Prompt-length `overrides` (higher long-context prices) and `input_cache_write_1h` are ignored; Anthropic `input_cache_write` is the 5-minute tier, which is what the card stores. A missing cache price means the provider has none and is stored as 0.
- **Ids are sent as-is, except provider prefixes.** OpenRouter resolves model aliases itself (e.g. `anthropic/claude-opus-5-5` returns `anthropic/claude-opus-5.5`), but some providers have a different prefix there: `xai/` is sent as `x-ai/` (`OPENROUTER_PROVIDER_ALIASES` in `lib/openrouter-pricing.ts`). A model OpenRouter doesn't list fails the run: remove its card entry once no session uses it, or, while sessions still use it, mark it `"manual": true` (see [Manual](#manual)).
- **Internal entries are skipped.** `openclaw/…` and `clawdbot/…` routing entries (e.g. `delivery-mirror`) stay at 0.
- **Manual entries are skipped.** An entry with `"manual": true` is never looked up, so its hand-maintained prices are neither overwritten nor reported as a failure.
- **Bounded.** Requests run 4 at a time with a 15 s per-request timeout under a 60 s overall budget, so stalled requests can't push the job past the runner timeout before the card is written.
- **Estimates.** Token metrics are estimates, normalized against provider billing before invoicing, so a reseller price list is accurate enough.

### Bedrock

Amazon Bedrock models are priced from the public AWS Price List instead of OpenRouter (#124). OpenClaw reports their usage under provider `amazon-bedrock` with the id it called: an application inference profile ARN, a system inference profile id (`global.anthropic.claude-opus-5-5`, `us.openai.gpt-6-2-sol`) or a bare model id. The optional `tokenMetrics.bedrock` block of `jeeves-scripts.json` says how to name and price them; on a managed instance, jeeves-tools writes it when it creates the instance's profiles:

```json
{
  "tokenMetrics": {
    "bedrock": {
      "region": "us-east-1",
      "profiles": {
        "arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc123": "global.anthropic.claude-opus-5-5"
      },
      "priceListModels": {
        "anthropic.claude-opus-5-5": "Claude Opus 5.5",
        "openai.gpt-6-2-sol": "OpenAI GPT-6.2 Sol",
        "cohere.embed-v4:0": "Embed v4"
      }
    }
  }
}
```

- **Profile map.** The collectors (OpenClaw and Claude Code, which logs Bedrock ids without a provider) key usage through `profiles`: a profile ARN listed there is counted as `amazon-bedrock/<the id it copies>`, so usage is bucketed by model, not by ARN, and stays continuous when a profile is recreated. An ARN not listed is kept as it is, goes in the pending file and fails the refresh (`profile ARN not in tokenMetrics.bedrock.profiles`) until it is added. System profile ids, system profile ARNs (keyed by the profile id they name) and model ids need no entry. Claude Code is keyed by the id it writes to its transcript: a Bedrock id is priced from the Price List, but a plain `claude-…` name is keyed `anthropic/…` and priced at Anthropic API rates, which differ from Bedrock's (for example, geographic profiles cost about 10% more). Check one transcript from a Claude Code session on Bedrock to see which it writes.
- **Price source.** For a card key `amazon-bedrock/<id>`, `admin-refresh-token-rates` strips the profile prefix (`global.`, `us.`, `eu.`, `apac.`, `jp.`, `au.`, `ca.`, `us-gov.`), looks the rest up in `priceListModels` to get the model's Price List name, and reads that model from `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrockFoundationModels/current/<region>/index.json` (no credentials), fetched once per run. Only on-demand rows priced per 1M tokens are read.
- **One region.** Every Bedrock key is priced in `tokenMetrics.bedrock.region`, the region the instance calls Bedrock in. A geographic profile of another area (`eu.`, `apac.`) or a profile ARN in another region is priced at that region's rates, which can differ or be missing; give such a model a `manual` entry.
- **Scope.** A `global.` profile reads the `*_global_standard` rows; a geographic profile or an in-region model reads `*_standard` (about 10% higher in us-east-1).
- **Base tier only**, as with OpenRouter: long-context rows and the 1-hour cache write are ignored. Cache write is the 5-minute tier, or the 30-minute one where it is the only tier (OpenAI). An embedding model lists only `InputTokenCount`, which is read as its input rate; absent rows are 0.
- **What fails.** A Bedrock key fails the run when `tokenMetrics.bedrock` is missing, the base model has no `priceListModels` entry, the name is not in the region's Price List, or it has no input price for the scope. A model neither source lists (or a first-party Amazon model, which is in a different offer) is priced with a `manual` entry under its `amazon-bedrock/<id>` key.

**Internal ids need no entry.** OpenClaw's internal `openclaw/…` and `clawdbot/…` ids (`openclaw/automation-result`, `openclaw/delivery-mirror`) are priced at zero automatically when the card doesn't list them (an entry on the card is used as it stands; the seed card lists `delivery-mirror` at 0). `admin-collect-token-metrics` and `admin-regenerate-token-metrics` count their tokens at zero cost and log each one once per run (`[token-metrics] internal model <id> priced at zero`); they never block a write or go in the pending file (#108).

If the collector encounters an unknown provider model (one not on the card and not internal), it:

1. Refuses to write any buckets for that run.
2. Records the unknown model ids in the pending file, `token-rates.pending.json` next to the card (a JSON array of ids).
3. Triggers the rate card refresh job and exits with code 1.

`admin-refresh-token-rates` fetches each pending id from its price source and adds it to the card once valid prices come back. After writing the card, the refresh re-reads the pending file and drops only the ids now on the card, so ids the collector adds while a refresh is fetching prices are kept. The file isn't locked, so an id added in the brief moment between that re-read and the write can be dropped; the collector records it again on its next run. Ids neither source can price (a model OpenRouter doesn't know, or a Bedrock model the AWS Price List can't price, see [Bedrock](#bedrock)) stay in it and fail the run until someone adds them by hand, usually as a `manual` entry (below), or, for a Bedrock profile ARN, maps the ARN in `tokenMetrics.bedrock.profiles`: the refresh then reads the pending ARN as the model it copies and prices that. To clear an id no session uses any more, delete it from `token-rates.pending.json`. The next collector run (97 minutes later) picks up the updated card and processes the held data.

### Manual

Edit `token-rates.json` directly. The schema:

```json
{
  "updatedAt": "2026-06-01T00:00:00Z",
  "source": "manual",
  "unit": "$/MTok",
  "models": {
    "anthropic/claude-sonnet-4-6": {
      "input": 3.0,
      "output": 15.0,
      "cacheRead": 0.3,
      "cacheWrite": 3.75
    }
  }
}
```

Rates are in **dollars per million tokens** ($/MTok). All four categories (`input`, `output`, `cacheRead`, `cacheWrite`) are required for each model. The model key format is `{provider}/{model}` matching what appears in transcript data.

Add `"manual": true` to an entry to maintain its prices by hand. `admin-refresh-token-rates` then skips it: it never looks the model up on OpenRouter, never overwrites its rates and never fails because OpenRouter doesn't list it. Use this for a model OpenRouter doesn't carry (it otherwise fails every refresh), or to pin a negotiated price. Without the flag, a hand-added entry is refreshed from OpenRouter like any other.

```json
"vendor/private-model": {
  "input": 1.0,
  "output": 4.0,
  "cacheRead": 0.1,
  "cacheWrite": 0,
  "manual": true
}
```

After adding a model manually, check it (#104):

1. `node bin/jeeves-scripts.js run admin-refresh-token-rates --dry-run` reports no failures and no pending model it can't price.
2. The same without `--dry-run` writes the card and clears the model from `token-rates.pending.json`.
3. The next `admin-collect-token-metrics` run (or one run now) is `ok` and writes buckets.
