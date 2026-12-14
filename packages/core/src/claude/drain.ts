/**
 * @module claude/drain
 *
 * `claude-drain`: files one Claude Code transcript chunk or one Claude
 * record, read as JSON from stdin (run by jeeves-server's `claude-transcript`
 * and `claude-record` routes), under the Claude root: `claude.root`, or
 * `--root` for this run (spec §2.9.2). Refuses an event the contract
 * doesn't know (exit 0, nothing filed); exits non-zero only when the
 * filesystem fails, so the server retries. Prints one JSON result line.
 */

import path from 'node:path';

import { argValue, type ParsedArgs } from '@karmaniverous/jeeves';

import { isAbsolutePath } from '../config/absolute-path.js';
import { derivePaths, loadConfig } from '../config/index.js';
import { readStdinJson } from '../lib/entity-store.js';
import { defineRunnable } from '../runnables/define-runnable.js';
import { isTranscript, readEvent } from './lib/events.js';
import { fileRecord, fileTranscript } from './lib/file-event.js';

/** The flags `claude-drain` accepts. */
export const claudeDrainFlags = {
  root: argValue('--root', '', {
    description: 'Absolute Claude root for this run (default: claude.root)',
  }),
};

/** What {@link claudeDrain} reads and writes. */
export interface ClaudeDrainDeps {
  /** `claude.root`, if configured. */
  configuredRoot: () => string | undefined;
  /** Where long lines' parts are staged: `<stateDir>/claude/parts`. */
  partsRoot: () => string;
  /** The event (default: stdin). */
  readBody: () => Promise<unknown>;
  /** The current time (ms). */
  now: () => number;
  /** The result line and notes (stdout). */
  log: (line: string) => void;
  /** Skips and refusals (stderr). */
  warn: (line: string) => void;
}

/**
 * File one event.
 *
 * @param flags - `--root`.
 * @param deps - I/O.
 * @throws When `--root` is relative, or the filesystem fails.
 */
export async function claudeDrain(
  flags: ParsedArgs<typeof claudeDrainFlags>,
  deps: ClaudeDrainDeps,
): Promise<void> {
  if (flags.root && !isAbsolutePath(flags.root))
    throw new Error(`--root must be an absolute path: ${flags.root}`);
  const root = flags.root || deps.configuredRoot();
  if (!root) {
    deps.warn('[claude-drain] skip: claude.root is not set; nothing filed');
    return;
  }
  const read = readEvent(await deps.readBody());
  if (!read.ok) {
    deps.warn(`[claude-drain] refused: ${read.reason}; nothing filed`);
    return;
  }
  const { event } = read;
  const filed = isTranscript(event)
    ? fileTranscript(event, root, deps.partsRoot(), deps.now())
    : fileRecord(event, root);
  for (const note of filed.notes) deps.warn(note);
  const { notes: _notes, ...result } = filed;
  deps.log(JSON.stringify({ type: event.type, ...result }));
}

/** The live dependencies. */
export const claudeDrainDeps = (): ClaudeDrainDeps => ({
  configuredRoot: () => loadConfig().claude?.root,
  partsRoot: () =>
    path.join(derivePaths(loadConfig()).stateDir, 'claude', 'parts'),
  readBody: readStdinJson,
  now: Date.now,
  log: (line) => {
    console.log(line);
  },
  warn: (line) => {
    console.error(line);
  },
});

export default defineRunnable({
  id: 'claude-drain',
  domain: 'claude',
  flags: claudeDrainFlags,
  description:
    "File one Claude transcript chunk or record read from stdin under the Claude root (run by jeeves-server's claude routes).",
  name: 'claude/drain',
  run: ({ flags }) => claudeDrain(flags, claudeDrainDeps()),
});
