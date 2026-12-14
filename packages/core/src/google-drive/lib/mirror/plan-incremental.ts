/**
 * @module google-drive/lib/mirror/plan-incremental
 *
 * Plan an incremental run: map each changed item onto the mirror through
 * the parent-id cache (never a walk), folders first. An item is inside the
 * mirror when its parent is a folder of the cache. A folder that leaves
 * the tree takes its files with it; one that enters is walked; one that
 * moves within the tree renames its directory. A name that `safeSegment`
 * refuses or that collides with another item's path is not applied: the
 * run does a full walk instead, which applies the exact collision rule.
 * Pure, but for `walk` (a folder that entered the tree).
 */

import type { ChangedItem } from './changes.js';
import {
  isAtOrUnder,
  isFolder,
  isSkipped,
  itemSegment,
  joinPath,
  rebase,
} from './items.js';
import { isDriveId } from './paths.js';
import { type Exists, isHeld, type LocalPlan, planFile } from './plan-full.js';
import type { Manifest, Pending, Tree, TreeFolder } from './state.js';
import type { WalkResult } from './walk.js';

/** The root was removed or trashed: the run fails and changes nothing. */
export class RootGoneError extends Error {
  constructor(rootId: string) {
    super(`ROOT-GONE: the mirrored folder ${rootId} was removed or trashed`);
    this.name = 'RootGoneError';
  }
}

/** A local directory to rename: folder `id`'s. */
export interface DirMove {
  id: string;
  from: string;
  to: string;
}

/** An incremental plan. */
export interface IncrementalPlan extends LocalPlan {
  dirMoves: DirMove[];
  /** The tree after the changes. */
  tree: Tree;
  /** The manifest with directory renames applied to its paths. */
  manifest: Manifest;
  /** The earlier runs' pending downloads still in the tree, renames applied. */
  pending: Pending;
  refused: string[];
}

/** What {@link planIncremental} reads. */
export interface IncrementalInput {
  items: readonly ChangedItem[];
  tree: Tree;
  manifest: Manifest;
  /** Downloads earlier runs left pending. */
  pending: Pending;
  exists: Exists;
  walk: (folderId: string, path: string, parent: string) => WalkResult;
}

/** Thrown inside the planner to switch the run to a full walk. */
class Collision extends Error {}

/** A changed item still in Drive. */
type Present = Extract<ChangedItem, { gone: false }>;

/** The item's parent when it is in Drive and not trashed. */
const liveParent = (i: ChangedItem): string | undefined =>
  i.gone || i.trashed ? undefined : i.parent;

/**
 * Plan the changes, or say why the run must do a full walk instead.
 *
 * @throws RootGoneError When the root was removed or trashed.
 */
export function planIncremental(
  input: IncrementalInput,
): IncrementalPlan | { fallback: 'collision'; detail: string } {
  const root = input.tree.rootFolderId;
  if (input.items.some((i) => i.id === root && (i.gone || i.trashed)))
    throw new RootGoneError(root);
  const folders: Record<string, TreeFolder> = {};
  for (const [id, f] of Object.entries(input.tree.folders))
    folders[id] = { ...f };
  const manifest: Manifest = {};
  for (const [id, e] of Object.entries(input.manifest)) manifest[id] = { ...e };
  const held = [...input.tree.held];
  // Paths of folders that left the tree in this batch: their directories
  // are still on disk while the renames are applied (deletions follow).
  const vacated: string[] = [];
  const pending: Pending = {};
  for (const [id, p] of Object.entries(input.pending)) pending[id] = { ...p };
  const plan: LocalPlan = { downloads: [], moves: [], deletes: [] };
  const deletes = new Map<string, string>();
  const out = {
    dirMoves: [] as DirMove[],
    refused: [] as string[],
  };

  // Every path an item holds (lower-cased) and its owner: folders, files,
  // planned and pending downloads, and held paths (owned by no item).
  let claimed = new Map<string, string>();
  const reindex = (): void => {
    claimed = new Map();
    const claim = (p: string, id: string): void => {
      if (!claimed.has(p.toLowerCase())) claimed.set(p.toLowerCase(), id);
    };
    for (const [id, f] of Object.entries(folders))
      if (f.path !== '') claim(f.path, id);
    for (const [id, e] of Object.entries(manifest)) claim(e.path, id);
    for (const d of plan.downloads) claim(d.path, d.id);
    for (const [id, p] of Object.entries(pending)) claim(p.path, id);
    for (const h of held) claim(h, '');
  };
  reindex();
  /** Throws Collision when another item holds `p` (case ignored). */
  const assertFree = (p: string, id: string): void => {
    const owner = claimed.get(p.toLowerCase());
    if (owner !== undefined && owner !== id)
      throw new Collision(
        `${JSON.stringify(p)} is taken by ${owner === '' ? 'a held path' : owner}`,
      );
  };
  /** The item's path under `parent`; throws Collision when unusable. */
  const pathFor = (item: Present, parent: string): string => {
    const segment = itemSegment(item.name, item.mimeType);
    if (segment === undefined || !isDriveId(item.id))
      throw new Collision(`unsafe name or id for ${item.id}`);
    const p = joinPath(folders[parent]?.path ?? '', segment);
    assertFree(p, item.id);
    return p;
  };
  const remove = (id: string, path: string): void => {
    Reflect.deleteProperty(pending, id);
    if (!isHeld(path, held)) deletes.set(id, path);
  };

  const folderOut = (item: ChangedItem): void => {
    const f = folders[item.id];
    if (f === undefined) return;
    const under = (p: string): boolean => isAtOrUnder(p, f.path);
    vacated.push(f.path);
    for (const [id, p] of Object.entries(pending))
      if (under(p.path)) Reflect.deleteProperty(pending, id);
    for (const [id, g] of Object.entries(folders))
      if (under(g.path)) Reflect.deleteProperty(folders, id);
    for (let i = held.length - 1; i >= 0; i--)
      if (under(held[i] ?? '')) held.splice(i, 1);
    // Files planned into it (by a walk earlier in this batch) leave too.
    const left = new Set<string>();
    plan.downloads = plan.downloads.filter((d) => {
      if (under(d.path)) left.add(d.id);
      return !under(d.path);
    });
    plan.moves = plan.moves.filter((m) => {
      if (under(m.to)) left.add(m.id);
      return !under(m.to);
    });
    for (const [id, e] of Object.entries(manifest))
      if (under(e.path) || left.has(id)) remove(id, e.path);
    reindex();
  };
  const folderIn = (item: Present, parent: string): void => {
    const to = pathFor(item, parent);
    const known = folders[item.id];
    if (known !== undefined) {
      const from = known.path;
      known.parent = parent;
      if (from === to) return;
      if (vacated.some((v) => isAtOrUnder(to, v)))
        throw new Collision(`${JSON.stringify(to)} is left by a folder`);
      out.dirMoves.push({ id: item.id, from, to });
      for (const g of Object.values(folders)) g.path = rebase(g.path, from, to);
      for (const e of Object.values(manifest))
        e.path = rebase(e.path, from, to);
      for (let i = 0; i < held.length; i++)
        held[i] = rebase(held[i] ?? '', from, to);
      for (let i = 0; i < vacated.length; i++)
        vacated[i] = rebase(vacated[i] ?? '', from, to);
      for (const [id, p] of deletes) deletes.set(id, rebase(p, from, to));
      for (const p of Object.values(pending)) p.path = rebase(p.path, from, to);
      // Moves and downloads already planned (from a folder walked in) too.
      for (const mv of plan.moves) {
        mv.from = rebase(mv.from, from, to);
        mv.to = rebase(mv.to, from, to);
      }
      for (const d of plan.downloads) d.path = rebase(d.path, from, to);
      reindex();
      return;
    }
    const walked = input.walk(item.id, to, parent);
    for (const [id, g] of Object.entries(walked.folders)) {
      assertFree(g.path, id);
      folders[id] = g;
    }
    held.push(...walked.held);
    out.refused.push(...walked.refused);
    for (const file of walked.files) {
      assertFree(file.path, file.id);
      deletes.delete(file.id);
      planFile(file, manifest, input.exists, plan);
    }
    reindex();
  };

  try {
    const changed = input.items.filter((i) => i.id !== root);
    const isFolderItem = (i: ChangedItem): boolean =>
      i.gone ? i.id in folders : isFolder(i.mimeType);
    // Classified once: a removed folder leaves `folders` as it is processed.
    let queue = changed.filter(isFolderItem);
    const files = changed.filter((i) => !isFolderItem(i));
    for (;;) {
      const waiting = new Set(queue.map((q) => q.id));
      const rest: ChangedItem[] = [];
      for (const item of queue) {
        const parent = liveParent(item);
        if (item.gone || parent === undefined) folderOut(item);
        else if (parent in folders) folderIn(item, parent);
        else if (waiting.has(parent)) rest.push(item);
        else folderOut(item);
      }
      // Folders still waiting on each other have no way into the tree.
      if (rest.length === 0 || rest.length === queue.length) {
        for (const item of rest) folderOut(item);
        break;
      }
      queue = rest;
    }
    for (const item of files) {
      const parent = liveParent(item);
      if (item.gone || parent === undefined || !(parent in folders)) {
        const e = manifest[item.id];
        if (e !== undefined) remove(item.id, e.path);
        else Reflect.deleteProperty(pending, item.id);
        continue;
      }
      if (isSkipped(item.mimeType)) continue;
      if (item.modifiedTime === undefined)
        throw new Collision(`no modifiedTime for ${item.id}`);
      const path = pathFor(item, parent);
      deletes.delete(item.id);
      const file = { id: item.id, mime: item.mimeType, path };
      planFile(
        { ...file, modifiedTime: item.modifiedTime },
        manifest,
        input.exists,
        plan,
      );
      const prev = manifest[item.id]?.path;
      if (prev !== undefined) claimed.delete(prev.toLowerCase());
      claimed.set(path.toLowerCase(), item.id);
    }
  } catch (e) {
    if (e instanceof Collision)
      return { fallback: 'collision', detail: e.message };
    throw e;
  }
  for (const [id, path] of deletes) plan.deletes.push({ id, path });
  return {
    ...plan,
    ...out,
    pending,
    manifest,
    tree: { ...input.tree, folders, held },
  };
}
