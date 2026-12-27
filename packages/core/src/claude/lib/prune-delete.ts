/**
 * @module claude/lib/prune-delete
 *
 * Deletes the files of a confirmed list, some at a time. A file goes only
 * while it still is what the list says and no thread summary names it. I/O:
 * the filesystem under the Claude root.
 */

import fs from 'node:fs';
import path from 'node:path';

import { getErrorMessage } from '@karmaniverous/jeeves';

import { type PruneEntry, sha256 } from './prune-list.js';
import { isRowPath, readRoot } from './prune-scan.js';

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
  /** Kept: they couldn't be read or deleted, for example while in use. */
  failed: { path: string; why: string }[];
}

/** Delete one file if it still is what the list says. */
const deleteListed = (file: string, listed: string): 'deleted' | 'changed' => {
  if (sha256(fs.readFileSync(file)) !== listed) return 'changed';
  fs.rmSync(file);
  return 'deleted';
};

/** Remove a subagent's folder once nothing is left in it. */
const removeIfEmpty = (folder: string): void => {
  try {
    fs.rmdirSync(folder);
  } catch {
    // Something is still in it, or it is in use: an empty folder does no harm.
  }
};

/**
 * Delete up to `limit` files of a confirmed list. A file is looked for only
 * among those found under `root`, which holds no link.
 *
 * @param root - The Claude root.
 * @param entries - The list.
 * @param limit - How many files at most.
 * @returns What was done.
 * @throws When the list names something that is not a filed row, or there is
 *   a link under `root`; nothing is deleted then.
 */
export const pruneListed = (
  root: string,
  entries: readonly PruneEntry[],
  limit: number,
): Pruned => {
  const stray = entries.find((entry) => !isRowPath(entry.path));
  if (stray) throw new Error(`Not a filed row: ${stray.path}`);
  const { files, isNamed } = readRoot(root);
  const present = new Set(files);
  const out: Pruned = {
    deleted: 0,
    gone: 0,
    changed: 0,
    named: 0,
    left: 0,
    failed: [],
  };
  const agentFolders = new Set<string>();
  for (const entry of entries) {
    const file = path.join(root, entry.path);
    if (entry.path.split('/').length === 4)
      agentFolders.add(path.dirname(file));
    if (!present.has(entry.path)) {
      out.gone++;
    } else if (isNamed(entry.path)) {
      out.named++;
    } else if (out.deleted >= limit) {
      out.left++;
    } else {
      try {
        out[deleteListed(file, entry.sha256)]++;
      } catch (error) {
        out.failed.push({ path: entry.path, why: getErrorMessage(error) });
      }
    }
  }
  agentFolders.forEach(removeIfEmpty);
  return out;
};
