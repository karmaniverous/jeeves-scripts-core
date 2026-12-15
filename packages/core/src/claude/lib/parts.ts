/**
 * @module claude/lib/parts
 *
 * A long log line arrives in parts, possibly out of order and in parallel
 * runs (Claude plugin spec Decision 46). Each part is staged, unmasked,
 * under the state directory, outside the Claude root (which jeeves-server
 * serves), in a folder per root, participant, thread, agent and line offset
 * ({@link partsDir}). The run that finds every part assembles the line and
 * removes the set. A set older than 7 days that never completed is dropped,
 * with one log line.
 */

import fs from 'node:fs';
import path from 'node:path';

import { lineHash, segment } from './names.js';
import { writeAtomic } from './write.js';

/** How long an incomplete set of parts is kept. */
export const STALE_PARTS_MS = 7 * 86_400_000;

/** One staged part: the fragment and how many parts the line has. */
interface StagedPart {
  of: number;
  text: string;
}

/**
 * Where a thread's parts are staged: keyed by the Claude root too, so two
 * roots on one install never share a set.
 */
export const threadPartsDir = (
  partsRoot: string,
  root: string,
  participant: string,
  thread: string,
): string =>
  path.join(partsRoot, lineHash(root), segment(participant), segment(thread));

/** Where one line's parts are staged, under {@link threadPartsDir}. */
export const partsDir = (
  threadParts: string,
  agent: string,
  offset: number,
): string => path.join(threadParts, agent, String(offset));

/** Read a staged part; `undefined` when it is missing or unreadable. */
const readPart = (file: string): StagedPart | undefined => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as StagedPart;
  } catch {
    return undefined;
  }
};

/**
 * Stage one part and, when every part is there, return the whole line.
 * The caller removes the set (with {@link removeParts}) once it has filed
 * the line.
 *
 * @param dir - The line's parts folder ({@link partsDir}).
 * @param index - This part's index.
 * @param of - How many parts the line has.
 * @param text - This part's fragment.
 * @returns The assembled line, or `undefined` while parts are missing.
 */
export const stagePart = (
  dir: string,
  index: number,
  of: number,
  text: string,
): string | undefined => {
  writeAtomic(path.join(dir, String(index)), JSON.stringify({ of, text }));
  const parts: string[] = [];
  for (let i = 0; i < of; i++) {
    const part = readPart(path.join(dir, String(i)));
    if (!part) return undefined;
    parts.push(part.text);
  }
  return parts.join('');
};

/** Remove a line's parts (already gone is fine). */
export const removeParts = (dir: string): void => {
  fs.rmSync(dir, { recursive: true, force: true });
};

/**
 * Drop every incomplete set of a thread whose newest part is older than
 * {@link STALE_PARTS_MS}.
 *
 * @param threadParts - The thread's parts folder ({@link threadPartsDir}).
 * @param now - The current time (ms).
 * @returns One log line per set dropped.
 */
export const dropStaleParts = (threadParts: string, now: number): string[] => {
  const root = threadParts;
  const dropped: string[] = [];
  const list = (dir: string): string[] =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
      : [];
  for (const agent of list(root))
    for (const offset of list(path.join(root, agent))) {
      const dir = path.join(root, agent, offset);
      const files = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(
        (f) => !f.endsWith('.tmp'),
      );
      const [first] = files;
      if (first === undefined) continue;
      const newest = Math.max(
        0,
        ...files.map(
          (f) =>
            fs.statSync(path.join(dir, f), { throwIfNoEntry: false })
              ?.mtimeMs ?? 0,
        ),
      );
      if (now - newest <= STALE_PARTS_MS) continue;
      const of = readPart(path.join(dir, first))?.of ?? '?';
      removeParts(dir);
      dropped.push(
        `[claude-drain] dropped stale parts of line ${agent}/${offset} (${String(files.length)} of ${String(of)}): never assembled, or resent after the line was filed`,
      );
    }
  return dropped;
};
