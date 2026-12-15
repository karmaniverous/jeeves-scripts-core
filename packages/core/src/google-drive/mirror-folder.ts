/**
 * @module google-drive/mirror-folder
 *
 * Runner entry point: mirror one Google Drive folder tree into a local
 * directory, exact files and Google exports, incremental from Drive's
 * change feed with a weekly full walk. A runnable for job instances
 * (Decisions 79-81): each mirror is a manifest entry running
 * `google-drive-mirror-folder` with its own `jobs.<jobId>.config`. An empty
 * config skips the run. Documented in `guides/google-drive.md` ("Folder
 * mirror").
 *
 * Flags:
 *   --live               write (default: dry run, no writes anywhere)
 *   --full               do a full walk this run
 *   --allow-mass-delete  apply deletions the guard blocked, this run only
 */

import { argFlag, type ParsedArgs } from '@karmaniverous/jeeves';
import { getRunnerClient } from '@karmaniverous/jeeves-runner';

import { gogWithRetry } from '../lib/gog.js';
import { defineRunnable } from '../runnables/define-runnable.js';
import { createDriveClient, type DriveClient } from './lib/drive-client.js';
import {
  type MirrorFolderConfig,
  mirrorFolderConfigSchema,
  resolveLocalRoot,
  withDefaults,
} from './lib/mirror/config.js';
import { runMirror } from './lib/mirror/mirror.js';
import { makeBudget } from './lib/mirror/run-limits.js';
import { createMirrorStore, type StateClient } from './lib/mirror/state.js';
import {
  mirrorExitCode,
  mirrorGuardLines,
  mirrorMeta,
} from './lib/mirror/summary.js';

/** The flags `google-drive-mirror-folder` accepts. */
export const mirrorFolderFlags = {
  live: argFlag('--live', 'Write (default: dry run, no writes anywhere)'),
  full: argFlag('--full', 'Do a full walk this run'),
  allowMassDelete: argFlag(
    '--allow-mass-delete',
    'Apply deletions the mass-deletion guard blocked, this run only',
  ),
};

/** Parsed {@link mirrorFolderFlags}. */
export type MirrorFolderFlags = ParsedArgs<typeof mirrorFolderFlags>;

/** Per-call gog timeouts (spec §2.3.3). */
const LIST_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
/** One change-feed read follows every page, so it gets ten minutes. */
const FEED_TIMEOUT_MS = 600_000;

/** What {@link mirrorFolder} reads and calls. */
export interface MirrorFolderDeps {
  /** The Drive client for an account. */
  client: (account: string) => DriveClient;
  /** Runner client (state). */
  runner: () => StateClient & { close: () => void };
  /** Resolve a silo path (throws on an unknown silo). */
  silo?: (name: string, segments: string[]) => string;
  /** Register the SIGTERM handler. */
  onSigterm: (handler: () => void) => void;
  /** When the process started (ms), the budget's clock origin. */
  startedAt: () => number;
  now: () => Date;
  clock: () => number;
  log: (line: string) => void;
}

/** The live collaborators. */
export const mirrorFolderDeps = (): MirrorFolderDeps => ({
  client: (account) =>
    createDriveClient(account, gogWithRetry, {
      listTimeoutMs: LIST_TIMEOUT_MS,
      downloadTimeoutMs: DOWNLOAD_TIMEOUT_MS,
      feedTimeoutMs: FEED_TIMEOUT_MS,
    }),
  runner: () => getRunnerClient(),
  onSigterm: (handler) => {
    process.on('SIGTERM', handler);
  },
  startedAt: () => Date.now() - process.uptime() * 1000,
  now: () => new Date(),
  clock: () => Date.now(),
  log: (line) => {
    console.log(line);
  },
});

/** Run one mirror job (dry run unless `--live`). */
export async function mirrorFolder(
  flags: MirrorFolderFlags,
  jobId: string,
  config: MirrorFolderConfig,
  deps: MirrorFolderDeps,
): Promise<void> {
  const settings = withDefaults(config, jobId);
  if (settings === undefined) {
    deps.log(`[skip] ${jobId}: no mirror configured (jobs.${jobId}.config)`);
    return;
  }
  const root = resolveLocalRoot(settings.localRoot, deps.silo);
  let stop = false;
  deps.onSigterm(() => {
    stop = true;
    deps.log('SIGTERM: finishing the current download, then stopping');
  });
  const budget =
    settings.budgetMs === undefined
      ? undefined
      : makeBudget(
          settings.budgetMs - (deps.clock() - deps.startedAt()),
          deps.clock,
        );
  const runner = deps.runner();
  try {
    const summary = await runMirror({
      client: deps.client(settings.account),
      store: createMirrorStore(runner, jobId, flags.live),
      settings,
      root,
      jobId,
      live: flags.live,
      full: flags.full,
      allowMassDelete: flags.allowMassDelete,
      budget,
      shouldStop: () => stop,
      now: deps.now,
      clock: deps.clock,
      log: deps.log,
    });
    for (const line of mirrorGuardLines(summary)) deps.log(line);
    deps.log(`JR_RESULT:${JSON.stringify({ meta: mirrorMeta(summary) })}`);
    process.exitCode = mirrorExitCode(summary);
  } finally {
    runner.close();
  }
}

export default defineRunnable({
  id: 'google-drive-mirror-folder',
  domain: 'google-drive',
  name: 'google-drive/mirror-folder',
  flags: mirrorFolderFlags,
  configSchema: mirrorFolderConfigSchema,
  run: ({ flags, jobId, config }) =>
    mirrorFolder(flags, jobId, config, mirrorFolderDeps()),
});
