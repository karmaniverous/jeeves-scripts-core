/**
 * @module claude/lib/prune-list
 *
 * The list `claude-prune` writes for a person to confirm, and deletes by:
 * one JSON line per file, with the sha256 it had and why it is on the list.
 * The list's own sha256 stands for what was confirmed. Pure but for the
 * file it reads and writes.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';

import { z } from 'zod';

import { writeAtomic } from './write.js';

/** One file to delete. */
const pruneEntrySchema = z.strictObject({
  /** Its path under the Claude root, with forward slashes. */
  path: z.string().min(1),
  /** The sha256 of its bytes when it was listed. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Why it is no part of the conversation. */
  why: z.string().min(1),
});

/** One file to delete. */
export type PruneEntry = z.infer<typeof pruneEntrySchema>;

/** The sha256 of some bytes, in hex. */
export const sha256 = (bytes: string | Buffer): string =>
  createHash('sha256').update(bytes).digest('hex');

/** One line of a list, or `undefined` when it is none. */
const parseLine = (line: string): PruneEntry | undefined => {
  try {
    return pruneEntrySchema.parse(JSON.parse(line));
  } catch {
    return undefined;
  }
};

/** Whether `file` may be written: it is new, empty or an earlier list. */
const isOurs = (file: string): boolean => {
  if (!fs.existsSync(file)) return true;
  const text = fs.readFileSync(file, 'utf8');
  const [first = ''] = text.split('\n');
  return text === '' || parseLine(first) !== undefined;
};

/**
 * Write a list, over an earlier one if there is one.
 *
 * @param file - Where to.
 * @param entries - Its files.
 * @returns The list's sha256.
 * @throws When `file` is something other than a list.
 */
export const writePruneList = (
  file: string,
  entries: readonly PruneEntry[],
): string => {
  if (!isOurs(file))
    throw new Error(`Not a list of claude-prune, so not overwritten: ${file}`);
  const text = entries.map((e) => `${JSON.stringify(e)}\n`).join('');
  writeAtomic(file, text);
  return sha256(text);
};

/**
 * Read a list, if it is the one that was confirmed.
 *
 * @param file - The list.
 * @param confirmed - The sha256 that `writePruneList` returned for it.
 * @returns Its files.
 * @throws When it is another list, or a line is malformed.
 */
export const readPruneList = (
  file: string,
  confirmed: string,
): PruneEntry[] => {
  const text = fs.readFileSync(file, 'utf8');
  const actual = sha256(text);
  if (actual !== confirmed)
    throw new Error(
      `--confirm doesn't match ${file}: its sha256 is ${actual}. Nothing was deleted.`,
    );
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => pruneEntrySchema.parse(JSON.parse(line)));
};
