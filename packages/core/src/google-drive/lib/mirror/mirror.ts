/**
 * @module google-drive/lib/mirror/mirror
 *
 * One run of a Drive folder mirror: choose the mode, plan (a full walk
 * against the manifest, or the change feed through the parent-id cache),
 * apply the local changes, save the state, then download within the
 * budget and save again. A run first finishes the local changes a killed
 * run recorded, if any; past that, every failure before the apply step
 * throws, so nothing more is written. A full walk asks for the start token
 * before it lists, reads the root (a root that is not a readable folder
 * fails the run before anything changes), and decides the mass-deletion
 * guard.
 */

import fs from 'node:fs';

import { getErrorMessage } from '@karmaniverous/jeeves';

import { compactGogError } from '../../../lib/gog-errors.js';
import type { DriveClient } from '../drive-client.js';
import { existsAfter, finishLocal, planLocal } from './apply.js';
import type { MirrorSettings } from './config.js';
import { mergePending, runDownloads } from './downloads.js';
import { isFolder } from './items.js';
import { type FullReason, fullWalkReason, tryIncremental } from './mode.js';
import { resolveInside } from './paths.js';
import { type Exists, guardTrips, isHeld, planFull } from './plan-full.js';
import type { DirMove } from './plan-incremental.js';
import type { Budget } from './run-limits.js';
import { sweepStaged } from './staged-moves.js';
import type {
  ChangesState,
  Manifest,
  MirrorState,
  MirrorStore,
  Tree,
} from './state.js';
import { walkTree } from './walk.js';

/** Everything one run reads and calls. */
export interface MirrorRun {
  client: DriveClient;
  store: MirrorStore;
  settings: MirrorSettings;
  /** The resolved mirror root. */
  root: string;
  jobId: string;
  live: boolean;
  full: boolean;
  allowMassDelete: boolean;
  budget: Budget | undefined;
  shouldStop: () => boolean;
  now: () => Date;
  clock: () => number;
  log: (line: string) => void;
}

/** What a run did. */
export interface MirrorSummary {
  jobId: string;
  live: boolean;
  mode: 'full' | 'incremental';
  new: number;
  updated: number;
  moved: number;
  deleted: number;
  deferred: number;
  failed: number;
  parked: number;
  pending: number;
  refused: number;
  /** Deletions the guard blocked (empty when it did not trip). */
  blockedDeletes: string[];
  firstErr: string | null;
}

/** A planned run, whichever mode. */
interface Planned {
  mode: 'full' | 'incremental';
  manifest: Manifest;
  tree: Tree;
  changes: ChangesState;
  dirMoves: DirMove[];
  deletes: { id: string; path: string }[];
  moves: { id: string; from: string; to: string }[];
  blocked: string[];
  refused: number;
}

const ROOT_FIELDS = 'id,name,mimeType,driveId,trashed';

/** Plan a full walk (logs `INCREMENTAL-UNAVAILABLE` and `WALK`). */
function planFullWalk(
  r: MirrorRun,
  state: MirrorState,
  exists: Exists,
): Planned {
  const { client, settings: s, log } = r;
  const rootItem = client.getFile(s.rootFolderId, undefined, ROOT_FIELDS);
  if (!isFolder(rootItem.mimeType) || rootItem.trashed === true)
    throw new Error(
      `ROOT-GONE: ${s.rootFolderId} is ${rootItem.trashed === true ? 'trashed' : 'not a folder'}`,
    );
  const driveId = rootItem.driveId ?? null;
  let pageToken: string | null = null;
  let unavailable: string | null = null;
  try {
    pageToken = client.changesStartToken(driveId ?? undefined);
  } catch (e) {
    unavailable = compactGogError(getErrorMessage(e)).split('\n')[0] ?? 'error';
    log(`INCREMENTAL-UNAVAILABLE ${unavailable}`);
  }
  const walk = walkTree(client, s.rootFolderId);
  log(
    `WALK ${String(walk.files.length)} files, ${String(Object.keys(walk.folders).length)} folders`,
  );
  for (const reason of walk.refused) log(`REFUSED ${reason}`);
  const plan = planFull({ ...walk, manifest: state.manifest, exists });
  const tripped =
    !r.allowMassDelete &&
    guardTrips(s, Object.keys(state.manifest).length, plan.deletes.length);
  const planned = new Set(plan.downloads.map((d) => d.id));
  const carried = Object.fromEntries(
    Object.entries(state.changes.pending).filter(([id]) => planned.has(id)),
  );
  const now = r.now().toISOString();
  return {
    mode: 'full',
    manifest: { ...state.manifest },
    tree: {
      rootFolderId: s.rootFolderId,
      driveId,
      walkedAt: now,
      folders: walk.folders,
      held: walk.held,
    },
    changes: {
      pageToken,
      driveId,
      lastFullWalkAt: now,
      fullWalkDue: tripped,
      incrementalUnavailable: unavailable,
      pending: mergePending(carried, plan.downloads),
    },
    dirMoves: [],
    deletes: tripped ? [] : plan.deletes,
    moves: plan.moves,
    blocked: tripped ? plan.deletes.map((d) => d.path) : [],
    refused: walk.refused.length,
  };
}

/** Plan this run: incremental when it can be, else a full walk. */
function planRun(r: MirrorRun, state: MirrorState, exists: Exists): Planned {
  let reason: FullReason | undefined = fullWalkReason(
    state,
    r.settings,
    r.full,
    r.now(),
  );
  if (reason === undefined && state.tree !== null) {
    const inc = tryIncremental(
      r.client,
      { ...state, tree: state.tree },
      r.settings,
      exists,
      r.log,
    );
    if (!('fallback' in inc)) {
      r.log('MODE incremental');
      r.log(`CHANGES ${String(inc.count)} (${String(inc.lookups)} lookups)`);
      for (const why of inc.plan.refused) r.log(`REFUSED ${why}`);
      return {
        mode: 'incremental',
        manifest: inc.plan.manifest,
        tree: inc.tree,
        changes: inc.changes,
        dirMoves: inc.plan.dirMoves,
        deletes: inc.plan.deletes,
        moves: inc.plan.moves,
        blocked: [],
        refused: inc.plan.refused.length,
      };
    }
    reason = inc.fallback;
  }
  r.log(`MODE full (${reason ?? 'no-token'})`);
  return planFullWalk(r, state, exists);
}

/**
 * Finish the local changes a killed run recorded (logs `RECOVER`) and plan
 * from the state they lead to; a dry run only plans from it. The record
 * stays until this run saves (finishing it again is harmless).
 */
function recover(r: MirrorRun, state: MirrorState): MirrorState {
  const a = state.applying;
  if (a === null) return state;
  r.log(`${r.live ? '' : 'WOULD '}RECOVER the local changes of a killed run`);
  if (r.live) {
    finishLocal(r.root, a, (next) => {
      r.store.save({ applying: next });
    });
  }
  return { ...state, ...a.state, applying: null };
}

/** Run the mirror once. */
export async function runMirror(r: MirrorRun): Promise<MirrorSummary> {
  const { settings: s, log } = r;
  log(s.label);
  log(`Source: Drive folder ${s.rootFolderId} as ${s.account}`);
  log(`Target: ${r.root}`);
  const onDisk: Exists = (rel) => {
    const abs = resolveInside(r.root, rel);
    return abs !== undefined && fs.existsSync(abs);
  };
  const loaded = r.store.load();
  // A dry run plans from a killed run's record without finishing it.
  const exists = existsAfter(onDisk, r.live ? null : loaded.applying);
  const p = planRun(r, recover(r, loaded), exists);
  const { manifest, tree, changes } = p;
  const { steps, counts: local } = planLocal(
    { root: r.root, live: r.live, log },
    p,
    manifest,
  );
  const any =
    steps.dirMoves.length + steps.deletes.length + steps.moves.length > 0;
  if (r.live && any) {
    const applying = {
      phase: 'apply' as const,
      ...steps,
      state: { manifest, tree, changes },
    };
    r.store.save({ applying });
    finishLocal(r.root, applying, (next) => {
      r.store.save({ applying: next });
    });
  }
  r.store.save({ manifest, tree, changes, applying: null });
  if (r.live && p.mode === 'full') {
    const paths = [
      ...Object.values(manifest).map((e) => e.path),
      ...Object.values(changes.pending).map((e) => e.path),
    ];
    const ownedPaths = new Set(paths.map((x) => x.toLowerCase()));
    const owned = (rel: string): boolean =>
      ownedPaths.has(rel.toLowerCase()) || isHeld(rel, tree.held);
    sweepStaged(r.root, owned, log);
  }
  const dl = await runDownloads(
    {
      client: r.client,
      root: r.root,
      live: r.live,
      log,
      maxAttempts: s.maxAttempts,
      budget: r.budget,
      shouldStop: r.shouldStop,
      checkpoint: (m, pending) => {
        r.store.save({ manifest: m, changes: { ...changes, pending } });
      },
      clock: r.clock,
    },
    manifest,
    changes.pending,
  );
  const clean = dl.failed === 0 && p.blocked.length === 0;
  r.store.save({
    manifest,
    changes,
    ...(clean ? { lastSync: r.now().toISOString() } : {}),
  });
  return {
    jobId: r.jobId,
    live: r.live,
    mode: p.mode,
    new: dl.new,
    updated: dl.updated,
    moved: local.moved,
    deleted: local.deleted,
    deferred: dl.deferred,
    failed: dl.failed,
    parked: Object.values(changes.pending).filter((e) => e.parked).length,
    pending: Object.keys(changes.pending).length,
    refused: p.refused + local.refused,
    blockedDeletes: p.blocked,
    firstErr: dl.firstErr,
  };
}
