/**
 * @module google-drive/lib/mirror/staged-moves
 *
 * Names for staged move sources, and the full-walk sweep of any left
 * behind. A file renamed onto a path another file is leaving (a swap, or
 * a chain of renames) first goes to `.<base>.<itemId>.<tag>.move` beside
 * its source (the tag hashes its recorded `modifiedTime`), so no file is
 * overwritten before it moves. The run's write-ahead record (see `apply`)
 * names every staged copy, so a killed run's are taken back by the next.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** A staged move source's name. */
const STAGED = /^\..+\.[\w-]+\.[0-9a-f]{8}\.move$/;

/** Case-folded key for path comparisons. */
export const key = (p: string): string => p.toLowerCase();

/**
 * The staged path of item `id`'s copy at `from` (relative, `/`-separated),
 * recorded at `modifiedTime`.
 */
export const stagedPath = (
  from: string,
  id: string,
  modifiedTime: string,
): string => {
  const tag = createHash('sha256').update(modifiedTime).digest('hex');
  return path.posix.join(
    path.posix.dirname(from),
    `.${path.posix.basename(from)}.${id}.${tag.slice(0, 8)}.move`,
  );
};

/**
 * Remove staged move sources left under `root` that no run took back (a
 * lost state, say), never a path `owned` says the mirror holds (a Drive
 * file may have such a name). Run after a full walk's moves.
 */
export function sweepStaged(
  root: string,
  owned: (rel: string) => boolean,
  log: (line: string) => void,
): void {
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (e.isDirectory()) walk(abs);
      else if (STAGED.test(e.name) && !owned(rel)) {
        fs.rmSync(abs, { force: true });
        log(`SWEPT ${rel}`);
      }
    }
  };
  if (fs.existsSync(root)) walk(root);
}
