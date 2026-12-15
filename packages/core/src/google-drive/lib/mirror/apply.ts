/**
 * @module google-drive/lib/mirror/apply
 *
 * The local side of a mirror run, as a write-ahead record: plan the
 * directory renames, deletions and moves (resolving every path inside the
 * mirror root or refusing it), record them with the state they lead to,
 * then make them in two idempotent phases (renames, deletions and staging;
 * then moves) and prune emptied directories. A run killed partway leaves
 * the record, and the next run finishes it before planning. Also one
 * download, through a temp file renamed over its target. A dry run logs
 * `WOULD …` lines and touches nothing.
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { DriveClient } from '../drive-client.js';
import { exportFormat, rebase } from './items.js';
import { resolveInside } from './paths.js';
import type { Deletion, Download, Exists, Move } from './plan-full.js';
import type { DirMove } from './plan-incremental.js';
import { key, stagedPath } from './staged-moves.js';
import type { Applying, Manifest } from './state.js';

/** What {@link planLocal} plans. */
export interface LocalChanges {
  dirMoves: readonly DirMove[];
  deletes: readonly Deletion[];
  moves: readonly Move[];
}

/** Counts of what was planned. */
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

/** The disk steps of {@link Applying}. */
export type LocalSteps = Pick<Applying, 'dirMoves' | 'deletes' | 'moves'>;

/**
 * Plan the local changes: log each, refuse any path outside the root, and
 * update `manifest` to match. Touches no file.
 */
export function planLocal(
  t: LocalTarget,
  changes: LocalChanges,
  manifest: Manifest,
): { steps: LocalSteps; counts: LocalCounts } {
  const counts: LocalCounts = { deleted: 0, moved: 0, refused: 0 };
  const steps: LocalSteps = { dirMoves: [], deletes: [], moves: [] };
  const would = t.live ? '' : 'WOULD ';
  const inside = (rel: string, action: string): boolean => {
    if (resolveInside(t.root, rel) !== undefined) return true;
    t.log(`REFUSED ${action} ${rel}: outside the mirror root`);
    counts.refused++;
    return false;
  };
  for (const m of changes.dirMoves) {
    if (!inside(m.from, 'move') || !inside(m.to, 'move')) continue;
    t.log(`${would}MOVE ${m.from}/ -> ${m.to}/`);
    // A case-only rename goes through a temporary name: on a
    // case-insensitive disk its target already "exists".
    if (m.from !== m.to && key(m.from) === key(m.to)) {
      const temp = stagedPath(m.from, m.id, m.to);
      steps.dirMoves.push({ from: m.from, to: temp }, { from: temp, to: m.to });
    } else steps.dirMoves.push({ from: m.from, to: m.to });
  }
  for (const d of changes.deletes) {
    if (!inside(d.path, 'delete')) continue;
    t.log(`${would}DELETE ${d.path}`);
    steps.deletes.push(d.path);
    Reflect.deleteProperty(manifest, d.id);
    counts.deleted++;
  }
  const moves = changes.moves.filter(
    (m) => inside(m.from, 'move') && inside(m.to, 'move'),
  );
  const targets = new Set(moves.map((m) => key(m.to)));
  for (const m of moves) {
    t.log(`${would}MOVE ${m.from} -> ${m.to}`);
    const entry = manifest[m.id];
    const staged = targets.has(key(m.from))
      ? stagedPath(m.from, m.id, entry?.modifiedTime ?? '')
      : null;
    steps.moves.push({ from: m.from, to: m.to, staged });
    if (entry !== undefined) manifest[m.id] = { ...entry, path: m.to };
    counts.moved++;
  }
  return { steps, counts };
}

/**
 * `exists` as it will be once record `a` is finished, for a dry run that
 * plans from a killed run's record without finishing it. Before the move
 * phase a path is also looked for where it was before each unmade
 * directory rename; a recorded move's target exists when its source does
 * (its staged copy, or before staging its `from`).
 */
export function existsAfter(exists: Exists, a: Applying | null): Exists {
  if (a === null) return exists;
  // Before the move phase the disk may show any prefix of the renames:
  // undo the unmade ones, last first, looking after each.
  const at = (rel: string): boolean => {
    if (exists(rel)) return true;
    if (a.phase === 'move') return false;
    let p = rel;
    for (const m of [...a.dirMoves].reverse()) {
      p = rebase(p, m.to, m.from);
      if (exists(p)) return true;
    }
    return false;
  };
  const moves = new Map(a.moves.map((m) => [key(m.to), m]));
  return (rel) => {
    if (at(rel)) return true;
    const m = moves.get(key(rel));
    if (m === undefined) return false;
    return at(m.staged ?? m.from) || (a.phase === 'apply' && at(m.from));
  };
}

/** Move `from` to `to` when `from` is there (a killed run may have moved it). */
function rename(from: string, to: string): void {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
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

/**
 * Make recorded local changes under `root`, from the phase `a` reached:
 * `apply` (directory renames, deletions, staging every source another
 * move targets), then `persist` the `move` phase, then the moves, then
 * prune. Each phase can be run again after a kill: within `apply` no file
 * reaches a path it reads, and within `move` every source (a staged copy,
 * or a path no move targets) is gone once moved.
 */
export function finishLocal(
  root: string,
  a: Applying,
  persist: (a: Applying) => void,
): void {
  const at = (rel: string): string => path.join(root, rel);
  if (a.phase === 'apply') {
    for (const m of a.dirMoves)
      if (!fs.existsSync(at(m.to))) rename(at(m.from), at(m.to));
    for (const d of a.deletes) fs.rmSync(at(d), { force: true });
    for (const m of a.moves)
      if (m.staged !== null) rename(at(m.from), at(m.staged));
    persist({ ...a, phase: 'move' });
  }
  for (const m of a.moves) rename(at(m.staged ?? m.from), at(m.to));
  const left = [
    ...a.dirMoves.map((m) => m.from),
    ...a.deletes,
    ...a.moves.map((m) => m.from),
  ];
  for (const rel of left) prune(root, path.dirname(at(rel)));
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
