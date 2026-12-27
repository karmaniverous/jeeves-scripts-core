/**
 * @module claude/prune
 *
 * `claude-prune`: takes out of the Claude root what `claude-drain` filed
 * before it filed only the conversation. By itself it only reports: how
 * many rows go and stay, by why, and a list of every file that goes. With
 * `--delete` it deletes the files of a list a person has confirmed, which
 * `--confirm` states by the list's sha256, up to `--limit` in one run.
 * Prints one JSON result line.
 */

import path from 'node:path';

import { argFlag, argValue, type ParsedArgs } from '@karmaniverous/jeeves';

import { isAbsolutePath } from '../config/absolute-path.js';
import { derivePaths, loadConfig } from '../config/index.js';
import { defineRunnable } from '../runnables/define-runnable.js';
import { pruneListed } from './lib/prune-delete.js';
import { readPruneList, writePruneList } from './lib/prune-list.js';
import { scanForPrune } from './lib/prune-scan.js';

/** The flags `claude-prune` accepts. */
export const claudePruneFlags = {
  root: argValue('--root', '', {
    description: 'Absolute Claude root for this run (default: claude.root)',
  }),
  list: argValue('--list', '', {
    description:
      'Absolute path of the list to write, or to delete by (default: claude/prune-list.jsonl in the state directory)',
  }),
  delete: argFlag('--delete', "Delete the list's files (default: report only)"),
  confirm: argValue('--confirm', '', {
    description: 'With --delete: the sha256 the report gave for the list',
  }),
  limit: argValue('--limit', '1000', {
    description: 'With --delete: how many files to delete at most',
  }),
};

/** What {@link claudePrune} reads and writes besides the root. */
export interface ClaudePruneDeps {
  /** `claude.root`, if configured. */
  configuredRoot: () => string | undefined;
  /** The list's path without `--list`. */
  defaultList: () => string;
  /** The result line (stdout). */
  log: (line: string) => void;
  /** A skip (stderr). */
  warn: (line: string) => void;
}

const absolute = (flag: string, value: string): string => {
  if (value && !isAbsolutePath(value))
    throw new Error(`${flag} must be an absolute path: ${value}`);
  return value;
};

/**
 * Report what would go, or delete a confirmed list.
 *
 * @param flags - The flags.
 * @param deps - Config and output.
 * @throws When a flag is malformed, the list is not the one confirmed, or
 *   the filesystem fails.
 */
export function claudePrune(
  flags: ParsedArgs<typeof claudePruneFlags>,
  deps: ClaudePruneDeps,
): void {
  const root = absolute('--root', flags.root) || deps.configuredRoot();
  const list = absolute('--list', flags.list) || deps.defaultList();
  if (!root) {
    deps.warn('[claude-prune] skip: claude.root is not set; nothing done');
    return;
  }
  if (!flags.delete) {
    const { entries, ...counts } = scanForPrune(root);
    const sha256 = writePruneList(list, entries);
    deps.log(
      JSON.stringify({ listed: entries.length, ...counts, list, sha256 }),
    );
    return;
  }
  if (!/^[1-9]\d*$/.test(flags.limit))
    throw new Error(`--limit must be a positive whole number: ${flags.limit}`);
  if (!flags.confirm)
    throw new Error(
      "--delete needs --confirm <the list's sha256>, from the report",
    );
  const entries = readPruneList(list, flags.confirm);
  deps.log(JSON.stringify(pruneListed(root, entries, Number(flags.limit))));
}

/** The live dependencies. */
export const claudePruneDeps = (): ClaudePruneDeps => ({
  configuredRoot: () => loadConfig().claude?.root,
  defaultList: () =>
    path.join(derivePaths(loadConfig()).stateDir, 'claude', 'prune-list.jsonl'),
  log: (line) => {
    console.log(line);
  },
  warn: (line) => {
    console.error(line);
  },
});

export default defineRunnable({
  id: 'claude-prune',
  domain: 'claude',
  flags: claudePruneFlags,
  description:
    'List the filed Claude transcript rows that are no part of the conversation; with --delete, delete a confirmed list.',
  name: 'claude/prune',
  run: ({ flags }) => {
    claudePrune(flags, claudePruneDeps());
  },
});
