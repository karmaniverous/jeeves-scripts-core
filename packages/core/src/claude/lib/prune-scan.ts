/**
 * @module claude/lib/prune-scan
 *
 * Finds what `claude-drain` filed before it filed only the conversation:
 * goes through the rows under a Claude root and asks `conversationOf` about
 * each. Rows that a thread summary names, rows that hold some conversation
 * and rows it doesn't recognise stay; records, summaries and any other file
 * are not looked at. Reads only.
 */

import fs from 'node:fs';
import path from 'node:path';

import { isRecord } from '../../lib/is-record.js';
import { conversationOf } from './conversation.js';
import { type PruneEntry, sha256 } from './prune-list.js';

/** A filed row's name: its time and the start of its id. */
const ROW_NAME = /\d{8}T\d{9}Z-[0-9a-f]{8}/;

/** A filed row's path: `<participant>/<thread>/[agent-<id>/]<name>.json`. */
const ROW_PATH = new RegExp(
  `^[^/]+/[^/]+/(?:agent-[^/]+/)?${ROW_NAME.source}\\.json$`,
);

/** The folder jeeves-meta keeps a thread's summary in. */
const SUMMARY_FOLDER = '/.meta/';

/** What a scan found. */
export interface PruneScan {
  /** The files to delete, sorted by path. */
  entries: PruneEntry[];
  /** Their size together. */
  bytes: number;
  /** How many rows go, by why. */
  goes: Record<string, number>;
  /** How many rows stay, by why. */
  stays: Record<string, number>;
}

/** Whether a path under the root is that of a filed row. */
export const isRowPath = (rel: string): boolean =>
  ROW_PATH.test(rel) && !rel.split('/').some((s) => /^\.+$/.test(s));

/** Every file under `root`, relative to it, with forward slashes, sorted. */
const filesUnder = (root: string): string[] =>
  fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(root, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join('/'),
    )
    .sort();

const namedIn = (root: string, files: readonly string[]): Set<string> => {
  const every = new RegExp(ROW_NAME.source, 'g');
  return new Set(
    files
      .filter((rel) => rel.includes(SUMMARY_FOLDER))
      .flatMap(
        (rel) =>
          fs.readFileSync(path.join(root, rel), 'utf8').match(every) ?? [],
      ),
  );
};

/**
 * The names of the rows that thread summaries give as their sources.
 *
 * @param root - The Claude root.
 * @returns The names, without `.json`.
 */
export const namedRows = (root: string): Set<string> =>
  namedIn(root, filesUnder(root));

/** Whether summaries name the row at `rel`. */
export const isNamed = (rel: string, named: ReadonlySet<string>): boolean =>
  named.has(path.posix.basename(rel, '.json'));

/** Why a filed row goes, or why it stays. */
const judge = (
  rel: string,
  text: string,
): { goes: string } | { stays: string } => {
  let filed: unknown;
  try {
    filed = JSON.parse(text);
  } catch {
    return { stays: 'not recognised' };
  }
  if (!isRecord(filed) || !isRecord(filed.message))
    return { stays: 'not recognised' };
  if (rel.split('/').length === 4) return { goes: 'subagent' };
  const said = conversationOf(filed.message);
  if (said.keep)
    return {
      stays:
        said.recognised && said.row === filed.message
          ? 'conversation'
          : said.recognised
            ? 'conversation in part'
            : 'not recognised',
    };
  return said.why === 'bookkeeping'
    ? { stays: 'not recognised' }
    : { goes: said.why };
};

const count = (into: Record<string, number>, key: string): void => {
  into[key] = (into[key] ?? 0) + 1;
};

/**
 * Find the filed rows that are no part of the conversation.
 *
 * @param root - The Claude root.
 * @returns What goes and what stays.
 */
export const scanForPrune = (root: string): PruneScan => {
  const files = filesUnder(root);
  const named = namedIn(root, files);
  const scan: PruneScan = { entries: [], bytes: 0, goes: {}, stays: {} };
  for (const rel of files.filter(isRowPath)) {
    const bytes = fs.readFileSync(path.join(root, rel));
    const verdict = judge(rel, bytes.toString('utf8'));
    if ('stays' in verdict) {
      count(scan.stays, verdict.stays);
    } else if (isNamed(rel, named)) {
      count(scan.stays, 'named by a summary');
    } else {
      count(scan.goes, verdict.goes);
      scan.bytes += bytes.length;
      scan.entries.push({
        path: rel,
        sha256: sha256(bytes),
        why: verdict.goes,
      });
    }
  }
  return scan;
};
