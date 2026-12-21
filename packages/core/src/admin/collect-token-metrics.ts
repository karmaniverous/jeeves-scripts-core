/**
 * @module collect-token-metrics
 *
 * Token metrics collector — scans OpenClaw usage and Claude Code
 * session logs, then writes immutable hourly rollup buckets to disk.
 *
 * Data sources:
 * - OpenClaw 2026.9+ agent SQLite store (constants().OPENCLAW_AGENT_DB_PATH, read-only,
 *   schema-pinned; exits non-zero on an unknown schema) when it exists,
 *   otherwise legacy gateway transcripts (constants().SESSIONS_DIR)
 * - Claude Code project sessions (CLAUDE_CODE_PROJECTS_DIR)
 *
 * Designed as a runner cron job. Only processes data up to the
 * previous closed UTC hour boundary so each bucket file is
 * write-once and immutable. Orchestration lives in lib/collect-run.ts;
 * the agent-DB collector (node:sqlite) is imported lazily, only when the
 * agent DB exists, so legacy hosts on Node older than 22.5 still run.
 *
 * On a DB host with no stored DB cursor, OpenClaw usage is counted from
 * the start of its history only when none was ever counted (no legacy
 * cursor entry, no bucket file holding OpenClaw usage), as on a brand-new
 * instance. Otherwise (a host upgraded to 2026.9) it refuses until
 * `regenerate-token-metrics --from <upgrade hour>` bootstraps the cursor.
 *
 * Config dependencies: constants().OPENCLAW_AGENT_DB_PATH, constants().SESSIONS_DIR,
 * CLAUDE_CODE_PROJECTS_DIR, TOKEN_METRICS_DIR, TOKEN_METRICS_NAMESPACE,
 * TOKEN_METRICS_CURSOR_KEY, TOKEN_METRICS_DB_CURSOR_KEY,
 * TOKEN_METRICS_CC_CURSOR_KEY, constants().TOKEN_RATES_PATH, constants().TOKEN_RATES_PENDING_PATH,
 * constants().TOKEN_RATES_SEED_PATH,
 * constants().SLACK_DM_NAMES_CACHE_PATH (files under `paths.tokenMetricsDir` in the instance config (or `TOKEN_METRICS_DIR`)), and the Slack user
 * cache (slack/lib/slack-cache).
 */

import fs from 'node:fs';

import { constants } from '../lib/constants.js';
import { triggerRunnerJob } from '../lib/runner-config.js';
import { defineRunnable } from '../runnables/define-runnable.js';
import { userCacheFile } from '../slack/lib/slack-cache.js';
import { currentHourBoundaryMs, flushBuckets } from './lib/bucket-io.js';
import { scanClaudeCodeSessions } from './lib/claude-code-session-scan.js';
import { type CollectDeps, runCollect } from './lib/collect-run.js';
import { applyDmNames, gatewayMemberName } from './lib/dm-name-sources.js';
import { hasOpenClawBuckets } from './lib/fresh-openclaw-history.js';
import { loadRateCard } from './lib/rate-card.js';
import { addPendingModels } from './lib/rate-card-pending.js';
import { ensureRateCard } from './lib/rate-card-seed.js';
import { scanAllSessions } from './lib/session-scanner.js';
import { openTokenMetricsState } from './lib/token-metrics-state.js';

/**
 * Record the unknown models as pending (refresh-token-rates adds them from
 * their price source), then trigger the refresh job via the runner HTTP API
 * (the port comes from the runner's own config). Fire-and-forget: the collector
 * doesn't wait for it to complete; a refused trigger is logged.
 *
 * @param unknownModels - Provider model ids missing from the rate card
 *   (internal ids never reach here).
 */
function triggerRateCardRefresh(unknownModels: string[]): void {
  try {
    addPendingModels(constants().TOKEN_RATES_PENDING_PATH, unknownModels);
  } catch (err: unknown) {
    console.error(
      '[collect-token-metrics] Could not record pending models:',
      err instanceof Error ? err.message : String(err),
    );
  }
  try {
    triggerRunnerJob('admin-refresh-token-rates')
      .then(({ status, body }) => {
        if (status >= 300)
          console.error(
            `[collect-token-metrics] Runner refused admin-refresh-token-rates (${String(status)}): ${body.slice(0, 200)}`,
          );
      })
      .catch(() => {
        // Ignore errors — the failure notification from this job is enough
      });
  } catch {
    // Best effort
  }
}

/** The live collaborators, from config when the job runs. */
export const collectDeps = (): CollectDeps => ({
  agentDbPath: constants().OPENCLAW_AGENT_DB_PATH,
  sessionsDir: constants().SESSIONS_DIR,
  useDb: fs.existsSync(constants().OPENCLAW_AGENT_DB_PATH),
  cutoffMs: currentHourBoundaryMs(),
  loadOpenClawCollector: () => import('./lib/openclaw-db/collect-openclaw.js'),
  scanLegacy: scanAllSessions,
  scanClaudeCode: scanClaudeCodeSessions,
  ensureRateCard: () => {
    ensureRateCard(
      constants().TOKEN_RATES_PATH,
      constants().TOKEN_RATES_SEED_PATH,
    );
  },
  knownModels: () => loadRateCard().models,
  triggerRateCardRefresh,
  nameDms: async (buckets) => {
    await applyDmNames(buckets, {
      cachePath: constants().SLACK_DM_NAMES_CACHE_PATH,
      usersPath: userCacheFile(),
      lookup: (id) => gatewayMemberName(id),
    });
  },
  flush: flushBuckets,
  hasOpenClawBuckets: () => hasOpenClawBuckets(),
  openState: openTokenMetricsState,
});

/** Collect the closed hours; a non-zero result sets the exit code. */
export async function collect(
  deps: CollectDeps,
  run: typeof runCollect = runCollect,
): Promise<void> {
  const code = await run(deps);
  if (code !== 0) process.exitCode = code;
}

export default defineRunnable({
  id: 'admin-collect-token-metrics',
  domain: 'admin',
  flags: {},
  name: 'collect-token-metrics',
  run: () => collect(collectDeps()),
});
