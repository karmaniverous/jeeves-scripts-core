/**
 * @module google-drive/lib/mirror/mode
 *
 * Which kind of run this is: a full walk (`MODE full (<reason>)`) when the
 * state or the config asks for one, else incremental; and the incremental
 * attempt, which falls back to a full walk in the same run when the feed
 * rejects the token, too many items need a lookup, a change would collide,
 * or its deletions are bulk.
 */

import type { DriveClient } from '../drive-client.js';
import {
  readFeed,
  reduceChanges,
  resolveChanges,
  TokenInvalidError,
} from './changes.js';
import type { MirrorSettings } from './config.js';
import { mergePending } from './downloads.js';
import { isAtOrUnder, rebase } from './items.js';
import { type Exists, guardTrips } from './plan-full.js';
import { type IncrementalPlan, planIncremental } from './plan-incremental.js';
import type { ChangesState, MirrorState, Pending, Tree } from './state.js';
import { walkTree } from './walk.js';

/** Why a run is a full walk. */
export type FullReason =
  | 'flag'
  | 'incremental-off'
  | 'no-token'
  | 'root-changed'
  | 'incremental-unavailable'
  | 'due'
  | 'scheduled'
  | 'token-invalid'
  | 'lookups'
  | 'collision'
  | 'bulk-delete';

/** An incremental run deleting more than this many files re-plans from a full walk. */
export const BULK_DELETES = 25;

const DAY_MS = 86_400_000;

/** Why this run must be a full walk, or `undefined` for an incremental run. */
export function fullWalkReason(
  state: MirrorState,
  s: Pick<MirrorSettings, 'rootFolderId' | 'incremental' | 'fullWalkEveryDays'>,
  full: boolean,
  now: Date,
): FullReason | undefined {
  const { tree, changes } = state;
  if (full) return 'flag';
  if (!s.incremental) return 'incremental-off';
  if (changes.incrementalUnavailable !== null) return 'incremental-unavailable';
  if (changes.pageToken === null || tree === null) return 'no-token';
  if (tree.rootFolderId !== s.rootFolderId) return 'root-changed';
  if (changes.fullWalkDue) return 'due';
  const last =
    changes.lastFullWalkAt === null ? 0 : Date.parse(changes.lastFullWalkAt);
  if (now.getTime() - last >= s.fullWalkEveryDays * DAY_MS) return 'scheduled';
  return undefined;
}

/** A planned incremental run. */
export interface IncrementalRun {
  plan: IncrementalPlan;
  tree: Tree;
  changes: ChangesState;
  count: number;
  lookups: number;
}

/**
 * Read and plan the change feed from the saved token.
 *
 * @returns The plan, or why the run must do a full walk instead.
 */
export function tryIncremental(
  client: DriveClient,
  state: MirrorState & { tree: Tree },
  limits: Pick<MirrorSettings, 'maxDeleteShare' | 'maxDeleteCount'>,
  exists: Exists,
  log: (line: string) => void,
): IncrementalRun | { fallback: FullReason } {
  const { tree, changes } = state;
  let feed;
  try {
    feed = readFeed(client, changes.pageToken ?? '', changes.driveId);
  } catch (e) {
    if (!(e instanceof TokenInvalidError)) throw e;
    log(e.message);
    return { fallback: 'token-invalid' };
  }
  const reduced = reduceChanges(feed.changes);
  const resolved = resolveChanges(client, reduced);
  if (resolved === undefined) return { fallback: 'lookups' };
  const plan = planIncremental({
    items: resolved.items,
    tree,
    manifest: state.manifest,
    exists,
    walk: (id, path, parent) => walkTree(client, id, path, parent),
  });
  if ('fallback' in plan) {
    log(`COLLISION ${plan.detail}`);
    return { fallback: 'collision' };
  }
  const baseline = Object.keys(state.manifest).length;
  if (
    plan.deletes.length > BULK_DELETES ||
    guardTrips(limits, baseline, plan.deletes.length)
  )
    return { fallback: 'bulk-delete' };
  const gone = new Set(plan.goneIds);
  const kept: Pending = {};
  for (const [id, p] of Object.entries(changes.pending)) {
    if (gone.has(id) || plan.gonePaths.some((g) => isAtOrUnder(p.path, g)))
      continue;
    let path = p.path;
    for (const m of plan.dirMoves) path = rebase(path, m.from, m.to);
    kept[id] = { ...p, path };
  }
  return {
    plan,
    tree: plan.tree,
    changes: {
      ...changes,
      pageToken: feed.newStartPageToken,
      pending: mergePending(kept, plan.downloads),
    },
    count: reduced.length,
    lookups: resolved.lookups,
  };
}
