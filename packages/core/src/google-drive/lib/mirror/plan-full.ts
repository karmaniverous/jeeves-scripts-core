/**
 * @module google-drive/lib/mirror/plan-full
 *
 * Plan a full walk against the manifest, and the mass-deletion guard.
 * Pure. A file is downloaded when it is new, changed, or missing on disk;
 * moved (its local copy renamed) when only its path changed; deleted when
 * it left the tree, unless its path is held for a name collision.
 */

import { isAtOrUnder } from './items.js';
import type { Manifest } from './state.js';
import type { MirrorFile } from './walk.js';

/** A file to download to `path`. */
export interface Download {
  id: string;
  path: string;
  modifiedTime: string;
  mime: string;
}

/** A local copy to rename. */
export interface Move {
  id: string;
  from: string;
  to: string;
}

/** A local copy to delete. */
export interface Deletion {
  id: string;
  path: string;
}

/** The local changes a run plans. */
export interface LocalPlan {
  downloads: Download[];
  moves: Move[];
  deletes: Deletion[];
}

/** Whether a mirror-relative path exists on disk. */
export type Exists = (path: string) => boolean;

/** Whether `path` is at or under a held path. */
export const isHeld = (path: string, held: readonly string[]): boolean =>
  held.some((h) => isAtOrUnder(path, h));

/**
 * Plan one file that is in the tree: download (new, changed, or no local
 * copy), move (path changed), both, or nothing.
 * Shared by the full walk and the incremental run.
 */
export function planFile(
  file: MirrorFile,
  manifest: Manifest,
  exists: Exists,
  plan: LocalPlan,
): void {
  const prev = manifest[file.id];
  const download = {
    id: file.id,
    path: file.path,
    modifiedTime: file.modifiedTime,
    mime: file.mime,
  };
  if (prev === undefined) {
    plan.downloads.push(download);
    return;
  }
  // A move whose copy is already at its target (a killed run's) is adopted.
  const move =
    prev.path !== file.path && (exists(prev.path) || exists(file.path));
  if (move) plan.moves.push({ id: file.id, from: prev.path, to: file.path });
  if (prev.modifiedTime !== file.modifiedTime) plan.downloads.push(download);
  else if (!move && !exists(file.path)) plan.downloads.push(download);
}

/** Plan a full walk's files against the manifest. */
export function planFull(input: {
  files: readonly MirrorFile[];
  held: readonly string[];
  manifest: Manifest;
  exists: Exists;
}): LocalPlan {
  const plan: LocalPlan = { downloads: [], moves: [], deletes: [] };
  for (const file of input.files)
    planFile(file, input.manifest, input.exists, plan);
  const listed = new Set(input.files.map((f) => f.id));
  for (const [id, entry] of Object.entries(input.manifest))
    if (!listed.has(id) && !isHeld(entry.path, input.held))
      plan.deletes.push({ id, path: entry.path });
  return plan;
}

/** The guard's thresholds; `null` turns a test off. */
export interface GuardLimits {
  maxDeleteShare: number | null;
  maxDeleteCount: number | null;
}

/**
 * Whether `deletes` deletions trip the guard against a manifest of
 * `baseline` files: over `maxDeleteShare` of them, or over
 * `maxDeleteCount`, whichever trips.
 */
export function guardTrips(
  limits: GuardLimits,
  baseline: number,
  deletes: number,
): boolean {
  const { maxDeleteShare: share, maxDeleteCount: count } = limits;
  if (share !== null && baseline > 0 && deletes > baseline * share) return true;
  return count !== null && deletes > count;
}
