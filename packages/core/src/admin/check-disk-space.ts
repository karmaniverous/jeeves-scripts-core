/**
 * @module admin/check-disk-space
 *
 * Runnable `admin-check-disk-space`: fails when a disk that Jeeves writes to
 * is nearly full, so that the runner alerts while there is still room to act.
 * Looks at the disks of the content, state and scripts directories, each disk
 * once. The limit is `jobs.admin-check-disk-space.maxUsedPercent`, read when
 * the job runs.
 */

import { statfsSync, statSync } from 'node:fs';

import { loadConfig } from '../config/loader.js';
import { paths } from '../config/paths.js';
import { defineRunnable } from '../runnables/define-runnable.js';

/** The runnable id; its `jobs.<id>` delta carries `maxUsedPercent`. */
const JOB_ID = 'admin-check-disk-space';

/** Used space, in percent, at which the run fails unless configured. */
export const DEFAULT_MAX_USED_PERCENT = 85;

const GB = 1e9;

/** One disk's space. */
export interface DiskSpace {
  /** A directory on it, which names it. */
  dir: string;
  /** Size, in bytes. */
  size: number;
  /** What an unprivileged process can still write, in bytes. */
  free: number;
}

/** The disks that hold `dirs`, each once, named by the first directory on it. */
export function disksOf(dirs: readonly string[]): DiskSpace[] {
  const byDevice = new Map<number, DiskSpace>();
  for (const dir of dirs) {
    const { dev } = statSync(dir);
    if (byDevice.has(dev)) continue;
    const { bsize, blocks, bavail } = statfsSync(dir);
    byDevice.set(dev, { dir, size: blocks * bsize, free: bavail * bsize });
  }
  return [...byDevice.values()];
}

/** The share of a disk that is taken, in percent. */
const usedPercent = ({ size, free }: DiskSpace): number =>
  (1 - free / size) * 100;

/** One line on a disk. */
const describe = (disk: DiskSpace): string =>
  `disk of ${disk.dir}: ${usedPercent(disk).toFixed(1)}% used, ${(disk.free / GB).toFixed(1)} GB of ${(disk.size / GB).toFixed(1)} GB free`;

/**
 * Logs each disk.
 *
 * @throws Error naming the disks at or above `maxUsedPercent`.
 */
export function checkDisks(
  disks: readonly DiskSpace[],
  maxUsedPercent: number,
): void {
  for (const disk of disks) console.log(describe(disk));
  const full = disks.filter((disk) => usedPercent(disk) >= maxUsedPercent);
  if (full.length > 0)
    throw new Error(
      `Nearly full (limit ${String(maxUsedPercent)}%): ${full.map(describe).join('; ')}`,
    );
}

export default defineRunnable({
  id: JOB_ID,
  domain: 'admin',
  flags: {},
  name: 'admin/check-disk-space',
  run: () => {
    const { contentDir, stateDir, scriptsDir } = paths();
    checkDisks(
      disksOf([contentDir, stateDir, scriptsDir]),
      loadConfig().jobs[JOB_ID]?.maxUsedPercent ?? DEFAULT_MAX_USED_PERCENT,
    );
  },
});
