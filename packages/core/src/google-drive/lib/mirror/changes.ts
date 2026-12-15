/**
 * @module google-drive/lib/mirror/changes
 *
 * Read Drive's change feed for the incremental run, reduce it to the last
 * change per item, and complete each item's metadata. gog's change entries
 * carry no `parents`, so an item missing any field the mirror needs is
 * looked up (`gog drive raw`); a lookup that finds nothing counts as
 * removed. Written over `DriveClient`, so `google-drive-sync` can use it.
 */

import { getErrorMessage } from '@karmaniverous/jeeves';

import type { ChangeFeed, DriveClient } from '../drive-client.js';
import type { DriveChange } from '../types.js';
import { isFolder } from './items.js';

/** The change feed rejected the page token: the run does a full walk. */
export class TokenInvalidError extends Error {
  constructor(cause: unknown) {
    super(`page token rejected: ${getErrorMessage(cause)}`);
    this.name = 'TokenInvalidError';
  }
}

/**
 * gog's not-found exit code (5), or the Drive API's 404 (`Error 404`).
 * Narrow on purpose: a match deletes the item's local copy.
 */
export const isNotFound = (e: unknown): boolean =>
  /failed \(exit 5\)|\bError 404\b/.test(getErrorMessage(e));

/** A rejected page token: exit 5, or a 400 or 404 that names the token. */
const isTokenRejection = (e: unknown): boolean => {
  const m = getErrorMessage(e);
  return (
    m.includes('failed (exit 5)') ||
    (/\b(400|404)\b/.test(m) && /page ?token/i.test(m))
  );
};

/**
 * Every change since `token`.
 *
 * @throws TokenInvalidError When the feed rejects the token; any other
 *   failure as is (the run fails).
 */
export function readFeed(
  client: Pick<DriveClient, 'listChanges'>,
  token: string,
  driveId: string | null,
): ChangeFeed {
  try {
    return client.listChanges(token, driveId ?? undefined);
  } catch (e) {
    if (isTokenRejection(e)) throw new TokenInvalidError(e);
    throw e;
  }
}

/** The last change per item; shared-drive (`drive`) changes ignored. */
export function reduceChanges(changes: readonly DriveChange[]): DriveChange[] {
  const last = new Map<string, DriveChange>();
  for (const c of changes) {
    const kind = c.type ?? c.changeType;
    if (kind === 'drive' || c.fileId === undefined) continue;
    last.delete(c.fileId);
    last.set(c.fileId, c);
  }
  return [...last.values()];
}

/** One changed item, as the mirror sees it: gone, or present with its metadata. */
export type ChangedItem =
  | {
      id: string;
      /** Removed, or no longer visible. */
      gone: true;
    }
  | {
      id: string;
      gone: false;
      name: string;
      mimeType: string;
      trashed: boolean;
      /** Absent for a folder gog gave without one. */
      modifiedTime?: string;
      /** Its parent (Drive items have one); absent for a root of its own. */
      parent?: string;
    };

/** The fields a lookup asks for. */
export const LOOKUP_FIELDS =
  'id,name,mimeType,parents,trashed,modifiedTime,driveId';

/** At most this many lookups in one run; more means a full walk. */
export const MAX_LOOKUPS = 1000;

type ItemFields = NonNullable<DriveChange['file']>;
type CompleteFields = ItemFields & { name: string; mimeType: string };

/** Whether gog's entry has every field the mirror needs. */
const complete = (f: ItemFields | undefined): f is CompleteFields =>
  f?.name !== undefined &&
  f.mimeType !== undefined &&
  f.parents !== undefined &&
  (isFolder(f.mimeType) || f.modifiedTime !== undefined);

const fromFields = (id: string, f: CompleteFields): ChangedItem => ({
  id,
  gone: false,
  name: f.name,
  mimeType: f.mimeType,
  trashed: f.trashed === true,
  modifiedTime: f.modifiedTime,
  parent: f.parents?.[0],
});

/** The items and the lookups made, or `undefined` when over the lookup cap. */
export interface Resolved {
  items: ChangedItem[];
  lookups: number;
}

/**
 * Complete each reduced change's metadata, looking up what gog left out.
 *
 * @returns `undefined` when more than `maxLookups` items need a lookup.
 */
export function resolveChanges(
  client: Pick<DriveClient, 'getFile'>,
  changes: readonly DriveChange[],
  maxLookups = MAX_LOOKUPS,
): Resolved | undefined {
  const needed = changes.filter((c) => !c.removed && !complete(c.file)).length;
  if (needed > maxLookups) return undefined;
  const items = changes.map((c): ChangedItem => {
    const id = c.fileId ?? '';
    if (c.removed) return { id, gone: true };
    if (complete(c.file)) return fromFields(id, c.file);
    try {
      return fromFields(id, client.getFile(id, undefined, LOOKUP_FIELDS));
    } catch (e) {
      if (isNotFound(e)) return { id, gone: true };
      throw e;
    }
  });
  return { items, lookups: needed };
}
