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

/** A filed row's path: `<participant>/<thread>/[agent-<id>/]<name>.json`. */
const ROW_PATH =
  /^(?!.*\/\.\.?\/)(?!\.\.?\/)[^/\\]+\/[^/\\]+\/(?:agent-[^/\\]+\/)?(\d{8}T\d{9}Z)-[0-9a-f]{8}\.json$/;

/** The time a filed row's name starts with, wherever a summary gives it. */
const ROW_TIME = /\d{8}T\d{9}Z/g;

/** A file in a folder jeeves-meta keeps a summary in. */
const SUMMARY = /(?:^|\/)\.meta\//;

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
export const isRowPath = (rel: string): boolean => ROW_PATH.test(rel);

/**
 * Every file under a folder, relative to it, with forward slashes. Links
 * are neither listed nor followed, so nothing outside the folder is.
 *
 * @throws When a summary is behind a link: what it names would be missed.
 */
const filesUnder = (folder: string, under = ''): string[] =>
  fs
    .readdirSync(path.join(folder, under), { withFileTypes: true })
    .flatMap((entry) => {
      const rel = `${under}${entry.name}`;
      if (entry.isDirectory()) return filesUnder(folder, `${rel}/`);
      if (entry.isSymbolicLink() && SUMMARY.test(`${rel}/`))
        throw new Error(`A summary behind a link can't be read: ${rel}`);
      return entry.isFile() ? [rel] : [];
    });

/** What is under a Claude root. */
export interface RootFiles {
  /** Every file, relative to the root, with forward slashes. */
  files: string[];
  /**
   * Whether a summary names the row at a path. Summaries often give only a
   * row's time, so every row of that time counts as named.
   */
  isNamed: (rel: string) => boolean;
}

/**
 * List a Claude root, and read what its thread summaries name.
 *
 * @param root - The Claude root.
 * @returns Its files, and which rows are named.
 */
export const readRoot = (root: string): RootFiles => {
  const files = filesUnder(root);
  const times = new Set(
    files
      .filter((rel) => SUMMARY.test(rel))
      .flatMap(
        (rel) =>
          fs.readFileSync(path.join(root, rel), 'utf8').match(ROW_TIME) ?? [],
      ),
  );
  return {
    files,
    isNamed: (rel) => times.has(ROW_PATH.exec(rel)?.[1] ?? ''),
  };
};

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
  const { files, isNamed } = readRoot(root);
  const scan: PruneScan = { entries: [], bytes: 0, goes: {}, stays: {} };
  for (const rel of files.filter(isRowPath).sort()) {
    const bytes = fs.readFileSync(path.join(root, rel));
    const verdict = judge(rel, bytes.toString('utf8'));
    if ('stays' in verdict) {
      count(scan.stays, verdict.stays);
    } else if (isNamed(rel)) {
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
