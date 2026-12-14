/**
 * @module google-drive/lib/mirror/state
 *
 * The mirror's runner state (namespace `google-drive`, keys
 * `mirror:<jobId>:manifest | lastSync | tree | changes | applying`), with
 * Zod schemas read at the boundary. A dry run's store reads and never
 * writes, so a dry run consumes no changes. Writes go in a fixed order
 * (manifest, tree, changes, applying, lastSync), so a run killed between
 * them replays cleanly. `applying` is the write-ahead record of a run's
 * local changes (see `apply`).
 */

import { z } from 'zod';

/** The runner state namespace, shared with `google-drive-sync`. */
export const NAMESPACE = 'google-drive';

const manifestEntrySchema = z.looseObject({
  path: z.string(),
  modifiedTime: z.string(),
  mime: z.string(),
});

/** Drive file id → its local copy (`path` relative to the root, `/`-separated). */
export const manifestSchema = z.record(z.string(), manifestEntrySchema);
/** The manifest. */
export type Manifest = z.infer<typeof manifestSchema>;
/** One manifest entry. */
export type ManifestEntry = z.infer<typeof manifestEntrySchema>;

const folderSchema = z.object({
  parent: z.string().nullable(),
  path: z.string(),
});
/** A folder in the parent-id cache. */
export type TreeFolder = z.infer<typeof folderSchema>;

/** The parent-id cache: every folder of the mirror, the root at `""`. */
export const treeSchema = z.object({
  rootFolderId: z.string(),
  driveId: z.string().nullable(),
  walkedAt: z.string(),
  folders: z.record(z.string(), folderSchema),
  /** Paths held for a name collision: never deleted. */
  held: z.array(z.string()).default([]),
});
/** The parent-id cache. */
export type Tree = z.infer<typeof treeSchema>;

const pendingSchema = z.object({
  path: z.string(),
  modifiedTime: z.string(),
  mime: z.string(),
  attempts: z.number().int().nonnegative(),
  lastError: z.string().nullable(),
  parked: z.boolean(),
});
/** A download not yet done: deferred, failed or parked. */
export type PendingEntry = z.infer<typeof pendingSchema>;
/** Pending downloads by Drive file id, oldest first. */
export type Pending = Record<string, PendingEntry>;

/** The change-feed position and the pending downloads. */
export const changesSchema = z.object({
  pageToken: z.string().nullable(),
  driveId: z.string().nullable(),
  lastFullWalkAt: z.string().nullable(),
  fullWalkDue: z.boolean(),
  incrementalUnavailable: z.string().nullable(),
  pending: z.record(z.string(), pendingSchema),
});
/** The change-feed state. */
export type ChangesState = z.infer<typeof changesSchema>;

/** A mirror with no changes state yet. */
export const EMPTY_CHANGES: ChangesState = {
  pageToken: null,
  driveId: null,
  lastFullWalkAt: null,
  fullWalkDue: false,
  incrementalUnavailable: null,
  pending: {},
};

/**
 * A run's local changes, recorded before any is made, with the state they
 * lead to. Paths are relative to the mirror root. `phase` is `apply`
 * until directory renames, deletions and staging are done, then `move`.
 */
export const applyingSchema = z.object({
  phase: z.enum(['apply', 'move']),
  dirMoves: z.array(z.object({ from: z.string(), to: z.string() })),
  deletes: z.array(z.string()),
  /** File moves; `staged` is where a source another move targets goes first. */
  moves: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      staged: z.string().nullable(),
    }),
  ),
  state: z.object({
    manifest: manifestSchema,
    tree: treeSchema,
    changes: changesSchema,
  }),
});
/** A run's recorded local changes. */
export type Applying = z.infer<typeof applyingSchema>;

/** Everything a run reads. */
export interface MirrorState {
  manifest: Manifest;
  lastSync: string | null;
  tree: Tree | null;
  changes: ChangesState;
  /** Local changes a killed run recorded and may not have finished. */
  applying: Applying | null;
}

/** The runner calls the store uses. */
export interface StateClient {
  getState(namespace: string, key: string): string | null;
  setState(namespace: string, key: string, value: string): void;
}

/** What a run saves; each part is written only when given. */
export type MirrorSave = Partial<MirrorState> & { lastSync?: string };

/** The mirror's state for one job. */
export interface MirrorStore {
  load(): MirrorState;
  /** Write the given parts, in order; a dry run's store writes nothing. */
  save(parts: MirrorSave): void;
}

/** The state keys of a job: `mirror:<jobId>:<part>`. */
export const stateKey = (jobId: string, part: keyof MirrorState): string =>
  `mirror:${jobId}:${part}`;

/** A store over the runner state for `jobId`; `live: false` never writes. */
export function createMirrorStore(
  client: StateClient,
  jobId: string,
  live: boolean,
): MirrorStore {
  const read = <T>(part: keyof MirrorState, schema: z.ZodType<T>) => {
    const raw = client.getState(NAMESPACE, stateKey(jobId, part));
    return raw === null ? null : schema.parse(JSON.parse(raw));
  };
  return {
    load: () => ({
      manifest: read('manifest', manifestSchema) ?? {},
      lastSync: client.getState(NAMESPACE, stateKey(jobId, 'lastSync')),
      tree: read('tree', treeSchema),
      changes: read('changes', changesSchema) ?? { ...EMPTY_CHANGES },
      applying: read('applying', applyingSchema.nullable()),
    }),
    save: (parts) => {
      if (!live) return;
      const order = ['manifest', 'tree', 'changes'] as const;
      for (const part of order) {
        const value = parts[part];
        if (value !== undefined && value !== null)
          client.setState(
            NAMESPACE,
            stateKey(jobId, part),
            JSON.stringify(value),
          );
      }
      // `null` clears it.
      if (parts.applying !== undefined)
        client.setState(
          NAMESPACE,
          stateKey(jobId, 'applying'),
          JSON.stringify(parts.applying),
        );
      if (parts.lastSync !== undefined)
        client.setState(NAMESPACE, stateKey(jobId, 'lastSync'), parts.lastSync);
    },
  };
}
