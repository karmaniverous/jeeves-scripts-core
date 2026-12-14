/**
 * @module google-drive/lib/mirror/staged-moves
 *
 * Staging for moves that a swap or a chain of renames would otherwise
 * overwrite: each such source goes to `.<base>.<itemId>.<tag>.move` beside
 * it first (the tag hashes the recorded `modifiedTime`). A journal file in
 * the mirror root records which moves were staged, keyed to the manifest
 * the run started from, so a rerun after a kill knows a staged move whose
 * copy is gone was already made and does not stage the other item's file
 * now at its source. The run removes the journal once its state is saved.
 * Also the full-walk sweep of staged copies a killed run left.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

/** A staged move source's name. */
const STAGED = /^\..+\.[\w-]+\.[0-9a-f]{8}\.move$/;
const JOURNAL = '.mirror-moves.json';
const journalSchema = z.object({
  manifest: z.string(),
  staged: z.array(z.string()),
});

const hash = (s: string): string =>
  createHash('sha256').update(s).digest('hex');
/** Case-folded key for path comparisons. */
export const key = (p: string): string => p.toLowerCase();

/** The staged name of item `id`'s copy at `from`, recorded at `modifiedTime`. */
export const stagedPath = (
  from: string,
  id: string,
  modifiedTime: string,
): string =>
  path.join(
    path.dirname(from),
    `.${path.basename(from)}.${id}.${hash(modifiedTime).slice(0, 8)}.move`,
  );

/** One move, with absolute paths. */
export interface StagedMove {
  id: string;
  from: string;
  to: string;
  staged: string;
}
const moveKey = (m: StagedMove): string => `${m.id}\n${m.from}\n${m.to}`;

/** Whether two files hold the same bytes, read in chunks (any size). */
export function sameBytes(a: string, b: string): boolean {
  const fa = fs.openSync(a, 'r');
  const fb = fs.openSync(b, 'r');
  try {
    const ba = Buffer.alloc(1 << 16);
    const bb = Buffer.alloc(1 << 16);
    for (;;) {
      const n = fs.readSync(fa, ba, 0, ba.length, null);
      const m = fs.readSync(fb, bb, 0, bb.length, null);
      if (n !== m || !ba.subarray(0, n).equals(bb.subarray(0, m))) return false;
      if (n === 0) return true;
    }
  } finally {
    fs.closeSync(fa);
    fs.closeSync(fb);
  }
}

/**
 * Stage every source another move targets, and return the keys of staged
 * moves a killed run already made: its journal (for this same manifest)
 * lists them as staged and their staged copy is gone. Those are skipped.
 * A source is added to the journal right after it is staged, and every
 * staging precedes every move, so a listed move whose copy is gone was
 * made, and an unlisted one was not.
 */
export function stageMoves(
  root: string,
  manifestJson: string,
  moves: readonly StagedMove[],
  targets: ReadonlySet<string>,
): Set<string> {
  const file = path.join(root, JOURNAL);
  const manifest = hash(manifestJson);
  let listed: string[] = [];
  if (fs.existsSync(file)) {
    const parsed = journalSchema.safeParse(
      JSON.parse(fs.readFileSync(file, 'utf8')),
    );
    if (parsed.success && parsed.data.manifest === manifest)
      listed = parsed.data.staged;
  }
  const inJournal = new Set(listed);
  const done = new Set(
    moves
      .filter((m) => inJournal.has(moveKey(m)) && !fs.existsSync(m.staged))
      .map(moveKey),
  );
  for (const m of moves) {
    const k = moveKey(m);
    if (done.has(k) || m.from === m.to || !targets.has(key(m.from))) continue;
    if (!fs.existsSync(m.staged) && fs.existsSync(m.from))
      fs.renameSync(m.from, m.staged);
    if (!inJournal.has(k)) {
      inJournal.add(k);
      listed.push(k);
      fs.writeFileSync(file, JSON.stringify({ manifest, staged: listed }));
    }
  }
  return done;
}

/** The key {@link stageMoves} returns for a move. */
export { moveKey };

/** Remove the journal: the run's state is saved. */
export function clearJournal(root: string): void {
  fs.rmSync(path.join(root, JOURNAL), { force: true });
}

/**
 * Remove staged move sources a killed run left under `root` that no move
 * took back, never a path `owned` says the mirror holds (a Drive file may
 * have such a name). Run after a full walk's moves.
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
