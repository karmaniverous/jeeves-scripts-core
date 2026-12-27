/**
 * @module claude/lib/prune-delete
 *
 * Deletes the files of a confirmed list, some at a time. A file goes only
 * while it still is what the list says and no thread summary names it. I/O:
 * the filesystem under the Claude root.
 */

import fs from 'node:fs';
import path from 'node:path';

import { type PruneEntry, sha256 } from './prune-list.js';
import { isNamed, isRowPath, namedRows } from './prune-scan.js';

/** What one run did with a list. */
export interface Pruned {
  deleted: number;
  /** Already gone, for example deleted by an earlier run. */
  gone: number;
  /** Kept: the file has changed since it was listed. */
  changed: number;
  /** Kept: a summary names it by now. */
  named: number;
  /** Not reached: the next run goes on with them. */
  left: number;
}

/**
 * Delete up to `limit` files of a confirmed list.
 *
 * @param root - The Claude root.
 * @param entries - The list.
 * @param limit - How many files at most.
 * @returns What was done.
 * @throws When the list names something that is not a filed row under
 *   `root`; nothing is deleted then.
 */
export const pruneListed = (
  root: string,
  entries: readonly PruneEntry[],
  limit: number,
): Pruned => {
  const stray = entries.find((entry) => !isRowPath(entry.path));
  if (stray) throw new Error(`Not a filed row: ${stray.path}`);
  const named = namedRows(root);
  const out: Pruned = { deleted: 0, gone: 0, changed: 0, named: 0, left: 0 };
  const agentFolders = new Set<string>();
  for (const entry of entries) {
    const file = path.join(root, entry.path);
    if (!fs.existsSync(file)) {
      out.gone++;
    } else if (out.deleted >= limit) {
      out.left++;
    } else if (isNamed(entry.path, named)) {
      out.named++;
    } else if (sha256(fs.readFileSync(file)) !== entry.sha256) {
      out.changed++;
    } else {
      fs.rmSync(file);
      out.deleted++;
      if (entry.path.split('/').length === 4)
        agentFolders.add(path.dirname(file));
    }
  }
  for (const folder of agentFolders)
    if (fs.readdirSync(folder).length === 0) fs.rmdirSync(folder);
  return out;
};
