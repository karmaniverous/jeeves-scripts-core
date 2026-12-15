/**
 * @module google-drive/lib/mirror/walk
 *
 * The full walk: a folder tree listed breadth-first with batched parent
 * queries (`DriveClient.listChildren`, 25 parents a call), into the files
 * to mirror with their safe local paths and the folders of the parent-id
 * cache. Items with an unsafe id or name are refused; so is every sibling
 * whose segment collides case-insensitively with another's, and its path
 * is held (local copies at or under it are kept). A refused folder's
 * subtree is left out. A listing that can't be completed throws (from the
 * Drive client), so nothing downstream runs on a partial tree.
 */

import type { DriveClient } from '../drive-client.js';
import type { DriveFile } from '../types.js';
import { isFolder, isSkipped, itemSegment, joinPath } from './items.js';
import { isDriveId } from './paths.js';
import type { TreeFolder } from './state.js';

/** A Drive file to mirror, at its safe mirror-relative path. */
export interface MirrorFile {
  id: string;
  mime: string;
  modifiedTime: string;
  path: string;
}

/** What a walk found. */
export interface WalkResult {
  files: MirrorFile[];
  /** Every folder walked, the start folder included. */
  folders: Record<string, TreeFolder>;
  /** Paths held for a name collision. */
  held: string[];
  /** Why each refused item was left out. */
  refused: string[];
}

/** One listed child, with its segment. */
interface Child {
  item: DriveFile;
  segment: string | undefined;
}

/** Group listed items by parent id, dropping skipped types. */
function byParent(items: readonly DriveFile[]): Map<string, Child[]> {
  const groups = new Map<string, Child[]>();
  for (const item of items) {
    const parent = item.parents?.[0];
    if (parent === undefined || isSkipped(item.mimeType)) continue;
    const segment = itemSegment(item.name, item.mimeType);
    const list = groups.get(parent) ?? [];
    list.push({ item, segment });
    groups.set(parent, list);
  }
  return groups;
}

/** How many siblings use each segment (case-insensitively). */
function segmentUses(children: readonly Child[]): Map<string, number> {
  const uses = new Map<string, number>();
  for (const { segment } of children)
    if (segment !== undefined) {
      const key = segment.toLowerCase();
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  return uses;
}

/**
 * Walk the tree under `folderId`, whose own mirror-relative path is
 * `path` (`""` for the root) and parent `parent`.
 *
 * @throws When a listing is incomplete.
 */
export function walkTree(
  client: Pick<DriveClient, 'listChildren'>,
  folderId: string,
  path = '',
  parent: string | null = null,
): WalkResult {
  const result: WalkResult = {
    files: [],
    folders: { [folderId]: { parent, path } },
    held: [],
    refused: [],
  };
  let frontier = [folderId];
  while (frontier.length > 0) {
    const groups = byParent(client.listChildren(frontier));
    const next: string[] = [];
    for (const parentId of frontier) {
      const children = groups.get(parentId) ?? [];
      const base = result.folders[parentId]?.path ?? '';
      const uses = segmentUses(children);
      for (const { item, segment } of children) {
        const kind = isFolder(item.mimeType) ? 'folder' : 'file';
        const where = JSON.stringify(joinPath(base, item.name));
        if (!isDriveId(item.id) || segment === undefined) {
          result.refused.push(
            `unsafe Drive ${kind} ${where} (id ${JSON.stringify(item.id)})`,
          );
          continue;
        }
        const itemPath = joinPath(base, segment);
        if ((uses.get(segment.toLowerCase()) ?? 0) > 1) {
          result.refused.push(
            `Drive ${kind} ${where} (id ${item.id}) collides with a sibling at ${JSON.stringify(itemPath)}`,
          );
          result.held.push(itemPath);
          continue;
        }
        if (kind === 'folder') {
          result.folders[item.id] = { parent: parentId, path: itemPath };
          next.push(item.id);
        } else if (item.modifiedTime === undefined) {
          result.refused.push(`Drive file ${where} has no modifiedTime`);
        } else {
          result.files.push({
            id: item.id,
            mime: item.mimeType,
            modifiedTime: item.modifiedTime,
            path: itemPath,
          });
        }
      }
    }
    frontier = next;
  }
  return result;
}
