/**
 * @module google-drive/lib/mirror/downloads
 *
 * The download step: pending downloads (deferred, failed or parked by
 * earlier runs) merged with this run's, then tried oldest first within
 * the run budget. A success updates the manifest; a failure counts an
 * attempt, and `maxAttempts` failures at one `modifiedTime` park the file
 * until it changes. While downloading, the manifest and pending downloads
 * are checkpointed at most once a minute, so a killed run keeps its work.
 */

import { getErrorMessage } from '@karmaniverous/jeeves';

import { compactGogError } from '../../../lib/gog-errors.js';
import type { DriveClient } from '../drive-client.js';
import { downloadOne } from './apply.js';
import type { Download } from './plan-full.js';
import {
  type Budget,
  DEFAULT_CHECKPOINT_MS,
  makeCheckpoint,
} from './run-limits.js';
import type { Manifest, ManifestEntry, Pending } from './state.js';

/**
 * `base` with this run's planned downloads added. A planned file already
 * pending at the same `modifiedTime` keeps its attempts and parking; one
 * at a new `modifiedTime` starts afresh.
 */
export function mergePending(
  base: Pending,
  planned: readonly Download[],
): Pending {
  const out: Pending = { ...base };
  for (const { id, ...d } of planned) {
    const old = base[id];
    out[id] =
      old?.modifiedTime === d.modifiedTime
        ? { ...old, path: d.path, mime: d.mime }
        : { ...d, attempts: 0, lastError: null, parked: false };
  }
  return out;
}

/** What the download step did. */
export interface DownloadCounts {
  new: number;
  updated: number;
  deferred: number;
  failed: number;
  parked: number;
  /** The first failure's compacted error. */
  firstErr: string | null;
}

/** What the download step reads and calls. */
export interface DownloadStep {
  client: Pick<DriveClient, 'downloadTo' | 'exportTo'>;
  root: string;
  live: boolean;
  log: (line: string) => void;
  maxAttempts: number;
  budget: Budget | undefined;
  shouldStop: () => boolean;
  /** Saves the manifest and the pending downloads (a checkpoint). */
  checkpoint: (manifest: Manifest, pending: Pending) => void;
  clock: () => number;
  checkpointMs?: number;
}

/**
 * Try every pending download; `manifest` and `pending` are updated in
 * place. Each download is preceded by a macrotask yield, so a SIGTERM
 * handler can run and stop the loop after the current download.
 */
export async function runDownloads(
  step: DownloadStep,
  manifest: Manifest,
  pending: Pending,
): Promise<DownloadCounts> {
  const counts: DownloadCounts = {
    new: 0,
    updated: 0,
    deferred: 0,
    failed: 0,
    parked: 0,
    firstErr: null,
  };
  const cp = makeCheckpoint<ManifestEntry>(
    manifest,
    (progress) => {
      step.checkpoint(progress, pending);
    },
    step.clock,
    step.checkpointMs ?? DEFAULT_CHECKPOINT_MS,
  );
  for (const [id, p] of Object.entries(pending)) {
    if (p.parked) {
      counts.parked++;
      continue;
    }
    const kind = manifest[id] === undefined ? 'NEW' : 'UPDATE';
    if (!step.live) {
      step.log(`WOULD ${kind} ${p.path}`);
      counts[kind === 'NEW' ? 'new' : 'updated']++;
      continue;
    }
    // gog runs synchronously; yield so a pending SIGTERM handler can run.
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (step.shouldStop() || step.budget?.exhausted()) {
      step.log(`DEFERRED ${p.path}`);
      counts.deferred++;
      continue;
    }
    try {
      downloadOne(step.client, step.root, { id, ...p });
    } catch (e) {
      const error = compactGogError(getErrorMessage(e)).split('\n')[0] ?? '';
      counts.firstErr ??= error;
      const attempts = p.attempts + 1;
      const parked = attempts >= step.maxAttempts;
      pending[id] = { ...p, attempts, lastError: error, parked };
      step.log(`${parked ? 'PARKED' : 'FAILED'} ${p.path}: ${error}`);
      counts[parked ? 'parked' : 'failed']++;
      continue;
    }
    step.log(`${kind} ${p.path}`);
    counts[kind === 'NEW' ? 'new' : 'updated']++;
    const entry = { path: p.path, modifiedTime: p.modifiedTime, mime: p.mime };
    manifest[id] = entry;
    Reflect.deleteProperty(pending, id);
    cp.downloaded(id, entry);
  }
  return counts;
}
