/**
 * @module google-drive/lib/mirror/config
 *
 * The config of one `google-drive-mirror-folder` job
 * (`jobs.<jobId>.config`, merged over the runnable's own; Decisions 80,
 * 81): a strict schema that accepts `{}` (not configured: the run skips)
 * and otherwise requires `rootFolderId`, `account` and `localRoot`. The
 * defaults are applied by {@link withDefaults}, so a set key is told apart
 * from a default one. Pure, but for {@link resolveLocalRoot} (silo lookup).
 */

import path from 'node:path';

import { z } from 'zod';

import { siloPath } from '../../../config/silo-router.js';

/** A Drive id: letters, digits, `_` and `-`, never a leading `-`. */
const DRIVE_ID = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

/** An absolute path that is not a filesystem root. */
const absoluteDir = z
  .string()
  .refine((p) => path.isAbsolute(p), 'must be an absolute path')
  .refine(
    (p) => path.parse(path.resolve(p)).root !== path.resolve(p),
    'must not be a filesystem root',
  );

/** Where the mirror lands: an absolute path, or a path under a named silo. */
const localRootSchema = z.union([
  absoluteDir,
  z.strictObject({
    silo: z.string().min(1),
    path: z.array(z.string().min(1)).min(1),
  }),
]);

/** A mirror root, as the config holds it. */
export type LocalRoot = z.infer<typeof localRootSchema>;

/** The keys a configured mirror must set. */
const REQUIRED = ['rootFolderId', 'account', 'localRoot'] as const;

/** One mirror job's config, as set (no defaults applied). */
export const mirrorFolderConfigSchema = z
  .strictObject({
    /** The Drive folder to mirror. */
    rootFolderId: z.string().regex(DRIVE_ID, 'must be a Drive id').optional(),
    /** The account `gog` acts as. */
    account: z.email().optional(),
    /** Where the mirror lands. */
    localRoot: localRootSchema.optional(),
    /** First log line (default: the job id). */
    label: z.string().min(1).optional(),
    /** Run time budget in ms, from process start (default: none). */
    budgetMs: z.number().positive().optional(),
    /** Guard: deletions over this share of the manifest's files (default 0.2; `null`: off). */
    maxDeleteShare: z.number().min(0).max(1).nullable().optional(),
    /** Guard: deletions over this count (default `null`: off). */
    maxDeleteCount: z.number().int().nonnegative().nullable().optional(),
    /** Read Drive's change feed between full walks (default `true`). */
    incremental: z.boolean().optional(),
    /** A full walk at least this often, in days (default 7). */
    fullWalkEveryDays: z.number().int().min(1).optional(),
    /** Failed downloads at one `modifiedTime` before a file is parked (default 5). */
    maxAttempts: z.number().int().min(1).optional(),
  })
  .superRefine((c, ctx) => {
    if (Object.keys(c).length === 0) return;
    for (const key of REQUIRED)
      if (c[key] === undefined)
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `required once the mirror is configured (set ${REQUIRED.join(', ')})`,
        });
  });

/** One mirror job's config, as set. */
export type MirrorFolderConfig = z.infer<typeof mirrorFolderConfigSchema>;

/** A configured mirror with every default applied. */
export interface MirrorSettings {
  rootFolderId: string;
  account: string;
  localRoot: LocalRoot;
  label: string;
  budgetMs: number | undefined;
  maxDeleteShare: number | null;
  maxDeleteCount: number | null;
  incremental: boolean;
  fullWalkEveryDays: number;
  maxAttempts: number;
}

/**
 * The settings of a configured mirror, defaults applied; `undefined` for
 * an empty config (not configured). The schema guarantees that a
 * non-empty config sets every required key.
 */
export function withDefaults(
  c: MirrorFolderConfig,
  jobId: string,
): MirrorSettings | undefined {
  const { rootFolderId, account, localRoot } = c;
  if (
    rootFolderId === undefined ||
    account === undefined ||
    localRoot === undefined
  )
    return undefined;
  return {
    rootFolderId,
    account,
    localRoot,
    label: c.label ?? jobId,
    budgetMs: c.budgetMs,
    maxDeleteShare: c.maxDeleteShare === undefined ? 0.2 : c.maxDeleteShare,
    maxDeleteCount: c.maxDeleteCount ?? null,
    incremental: c.incremental ?? true,
    fullWalkEveryDays: c.fullWalkEveryDays ?? 7,
    maxAttempts: c.maxAttempts ?? 5,
  };
}

/** Resolve a mirror root to an absolute path (`siloPath` throws on an unknown silo). */
export const resolveLocalRoot = (
  root: LocalRoot,
  silo: (name: string, segments: string[]) => string = siloPath,
): string => (typeof root === 'string' ? root : silo(root.silo, root.path));
