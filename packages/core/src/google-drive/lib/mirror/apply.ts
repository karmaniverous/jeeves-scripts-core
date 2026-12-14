/**
 * @module google-drive/lib/mirror/apply
 *
 * The local side of a mirror run: directory renames, deletions, moves,
 * empty-directory pruning and one download. Every path is resolved inside
 * the mirror root or refused. A download goes to a unique temp file beside
 * its target and is renamed over it, so a failed one leaves the previous
 * copy intact. Applying a change twice is harmless: a move whose source is
 * gone and whose target exists is adopted, a swap or chain resumes from
 * its staged copies and journal (see `staged-moves`), and deleting a
 * missing file just drops its entry. A dry run logs `WOULD …` lines and
 * touches nothing.
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { DriveClient } from '../drive-client.js';
import { exportFormat } from './items.js';
import { resolveInside } from './paths.js';
import type { Deletion, Download, Move } from './plan-full.js';
import type { DirMove } from './plan-incremental.js';
import {
  key,
  moveKey,
  sameBytes,
  type StagedMove,
  stagedPath,
  stageMoves,
} from './staged-moves.js';
import type { Manifest } from './state.js';

/** What {@link applyLocal} changes. */
export interface LocalChanges {
  dirMoves: readonly DirMove[];
  deletes: readonly Deletion[];
  moves: readonly Move[];
}

/** Counts of what was applied. */
export interface LocalCounts {
  deleted: number;
  moved: number;
  refused: number;
}

/** The mirror root and how to report. */
export interface LocalTarget {
  root: string;
  live: boolean;
  log: (line: string) => void;
}

/** Remove empty directories from `dir` up to (not including) `root`. */
function prune(root: string, dir: string): void {
  const base = path.resolve(root);
  let d = path.resolve(dir);
  while (d.startsWith(base + path.sep) && fs.existsSync(d)) {
    if (fs.readdirSync(d).length > 0) return;
    fs.rmdirSync(d);
    d = path.dirname(d);
  }
}

/** Move `from` to `to`, adopting a move a killed run already made. */
function rename(from: string, to: string): void {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
}

/**
 * Apply directory renames, deletions and moves to the disk (when live)
 * and to `manifest` (always), then prune emptied directories.
 */
export function applyLocal(
  t: LocalTarget,
  changes: LocalChanges,
  manifest: Manifest,
): LocalCounts {
  const counts: LocalCounts = { deleted: 0, moved: 0, refused: 0 };
  const startManifest = JSON.stringify(manifest);
  const would = t.live ? '' : 'WOULD ';
  const emptied: string[] = [];
  const inside = (rel: string, action: string): string | undefined => {
    const abs = resolveInside(t.root, rel);
    if (abs === undefined) {
      t.log(`REFUSED ${action} ${rel}: outside the mirror root`);
      counts.refused++;
    }
    return abs;
  };
  for (const m of changes.dirMoves) {
    const from = inside(m.from, 'move');
    const to = inside(m.to, 'move');
    if (from === undefined || to === undefined) continue;
    t.log(`${would}MOVE ${m.from}/ -> ${m.to}/`);
    if (t.live && !fs.existsSync(to)) rename(from, to);
    emptied.push(path.dirname(from));
  }
  for (const d of changes.deletes) {
    const abs = inside(d.path, 'delete');
    if (abs === undefined) continue;
    t.log(`${would}DELETE ${d.path}`);
    if (t.live) fs.rmSync(abs, { force: true });
    Reflect.deleteProperty(manifest, d.id);
    emptied.push(path.dirname(abs));
    counts.deleted++;
  }
  const moves: (Move & { abs: StagedMove })[] = [];
  for (const m of changes.moves) {
    const from = inside(m.from, 'move');
    const to = inside(m.to, 'move');
    if (from === undefined || to === undefined) continue;
    const mtime = manifest[m.id]?.modifiedTime ?? '';
    const staged = stagedPath(from, m.id, mtime);
    moves.push({ ...m, abs: { id: m.id, from, to, staged } });
  }
  const targets = new Set(moves.map((m) => key(m.abs.to)));
  const done = t.live
    ? stageMoves(
        t.root,
        startManifest,
        moves.map((m) => m.abs),
        targets,
      )
    : new Set<string>();
  for (const m of moves) {
    const { from, to, staged } = m.abs;
    t.log(`${would}MOVE ${m.from} -> ${m.to}`);
    if (t.live && !done.has(moveKey(m.abs))) {
      // A staged copy is this item's recorded version (its tag says so);
      // the file at `from` may be another item's that a killed run moved
      // there. So the staged copy wins, and `from` goes only when it is
      // no move's target and the same bytes (a leftover); otherwise it is
      // kept, and said so.
      const useStaged = fs.existsSync(staged);
      if (useStaged && !targets.has(key(from)) && fs.existsSync(from)) {
        if (sameBytes(from, staged)) fs.rmSync(from);
        else t.log(`KEPT ${m.from}: not this item's recorded copy`);
      }
      rename(useStaged ? staged : from, to);
    }
    const entry = manifest[m.id];
    if (entry !== undefined) manifest[m.id] = { ...entry, path: m.to };
    emptied.push(path.dirname(from));
    counts.moved++;
  }
  if (t.live) for (const dir of emptied) prune(t.root, dir);
  return counts;
}

/**
 * Download one file to its path under `root` through a temp file beside
 * it (Google formats exported), renamed over the target.
 *
 * @throws When the path leaves the root or the download fails; the
 *   previous copy is then untouched and the temp file removed.
 */
export function downloadOne(
  client: Pick<DriveClient, 'downloadTo' | 'exportTo'>,
  root: string,
  d: Download,
): void {
  const target = resolveInside(root, d.path);
  if (target === undefined)
    throw new Error(`${d.path} is outside the mirror root`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // The temp name keeps the target's extension: gog swaps an export's
  // extension for the format's, which for a mirrored Google file is the target's.
  const temp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${randomUUID()}${path.extname(target)}`,
  );
  let written = temp;
  try {
    const format = exportFormat(d.mime);
    written =
      format === undefined
        ? client.downloadTo(d.id, temp)
        : client.exportTo(d.id, format, temp);
    fs.renameSync(written, target);
  } catch (e) {
    fs.rmSync(temp, { force: true });
    if (written !== temp) fs.rmSync(written, { force: true });
    throw e;
  }
}
