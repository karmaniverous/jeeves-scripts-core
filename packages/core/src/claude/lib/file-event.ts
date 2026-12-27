/**
 * @module claude/lib/file-event
 *
 * Files one accepted event under the Claude root (Claude plugin spec §4.13,
 * spec §2.9.2): the conversation in a transcript chunk (staging a long
 * line's parts first), or a record. Masks before writing, names each file from the
 * record itself (with Decision 94's fallbacks) and writes atomically, so a
 * retried or parallel run writes the same bytes to the same path. I/O: the
 * filesystem under `root` and, for a long line's parts, under `partsRoot`.
 */

import path from 'node:path';

import { conversationOf } from '@karmaniverous/jeeves-server-claude/contracts';

import { isRecord } from '../../lib/is-record.js';
import {
  envelopeText,
  recordMetadata,
  transcriptMetadata,
} from './envelope.js';
import type { RecordStdin, TranscriptStdin } from './events.js';
import { maskSecrets } from './mask.js';
import {
  fileStamp,
  hexPrefix,
  lineHash,
  receivedStamp,
  segment,
} from './names.js';
import {
  dropStaleParts,
  partsDir,
  removeParts,
  stagePart,
  threadPartsDir,
} from './parts.js';
import { writeAtomic } from './write.js';

/** The folder of the session's own long lines, among staged parts. */
const MAIN = 'main';

/** A record event's fields that the envelope carries instead of `message`. */
const ENVELOPE_ONLY = new Set(['type', 'v', 'receivedAt', 'identity']);

/** What one event filed, for the run's result line. */
export interface Filed {
  filed: number;
  dropped: number;
  /** Masked values by kind (never the values). */
  masked: Record<string, number>;
  /** Set while a long line waits for parts. */
  staged?: string;
  /** Lines logged on the way (fallback names, stale parts). */
  notes: string[];
}

const addCounts = (
  into: Record<string, number>,
  counts: Record<string, number>,
): void => {
  for (const [k, n] of Object.entries(counts)) into[k] = (into[k] ?? 0) + n;
};

/** A thread's folder: `<root>/<participant>/<thread>`. */
const threadDir = (root: string, participant: string, thread: string) =>
  path.join(root, segment(participant), segment(thread));

/** One line as filed: its message text and its name, or `undefined` to drop it. */
const placeLine = (
  raw: string,
  receivedAt: string,
  out: Filed,
): { messageJson: string; name: string; why?: string } | undefined => {
  const { text, counts } = maskSecrets(raw);
  addCounts(out.masked, counts);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (!isRecord(parsed) || Array.isArray(parsed)) {
    return {
      messageJson: JSON.stringify({ unparsed: text }),
      name: `${receivedStamp(receivedAt)}-${lineHash(text)}`,
      why: 'not a JSON object',
    };
  }
  const said = conversationOf(parsed);
  if (!said.keep) return undefined;
  const stamp = fileStamp(parsed.timestamp);
  const id = hexPrefix(parsed.uuid);
  const why = [stamp ? '' : 'no timestamp', id ? '' : 'no uuid']
    .filter(Boolean)
    .join(', ');
  return {
    messageJson: said.row === parsed ? text : JSON.stringify(said.row),
    name: `${stamp ?? receivedStamp(receivedAt)}-${id ?? lineHash(text)}`,
    ...(why && { why }),
  };
};

/**
 * File the conversation in a transcript chunk, staging a part first. A
 * subagent's rows are none of it, so nothing of its chunks is filed.
 *
 * @param ev - The accepted chunk.
 * @param root - The Claude root.
 * @param partsRoot - Where long lines' parts are staged (outside `root`).
 * @param now - The current time (ms), for stale parts.
 * @returns What was filed.
 */
export const fileTranscript = (
  ev: TranscriptStdin,
  root: string,
  partsRoot: string,
  now: number,
): Filed => {
  const metadata = transcriptMetadata(ev);
  const dir = threadDir(root, metadata.participant, ev.sessionId);
  const parts = threadPartsDir(
    partsRoot,
    root,
    metadata.participant,
    ev.sessionId,
  );
  const out: Filed = { filed: 0, dropped: 0, masked: {}, notes: [] };
  if (ev.agentId) return { ...out, dropped: ev.lines.length };
  let lines = ev.lines;
  let staged: string | undefined;
  if (ev.part) {
    staged = partsDir(parts, MAIN, ev.offset);
    const line = stagePart(
      staged,
      ev.part.index,
      ev.part.of,
      ev.lines.join(''),
    );
    if (line === undefined) {
      out.staged = `${MAIN}/${String(ev.offset)}/${String(ev.part.index)}`;
      out.notes.push(...dropStaleParts(parts, now));
      return out;
    }
    lines = [line];
  }
  for (const raw of lines) {
    const placed = placeLine(raw, ev.receivedAt, out);
    if (!placed) {
      out.dropped++;
      continue;
    }
    const file = path.join(dir, `${placed.name}.json`);
    writeAtomic(file, envelopeText(metadata, placed.messageJson));
    out.filed++;
    if (placed.why)
      out.notes.push(
        `[claude-drain] fallback name (${placed.why}): ${path.relative(root, file)}`,
      );
  }
  if (staged) removeParts(staged);
  out.notes.push(...dropStaleParts(parts, now));
  return out;
};

/**
 * File a record under its insider and thread.
 *
 * @param ev - The accepted record event.
 * @param root - The Claude root.
 * @returns What was filed.
 */
export const fileRecord = (ev: RecordStdin, root: string): Filed => {
  const metadata = recordMetadata(ev);
  const record = Object.fromEntries(
    Object.entries(ev).filter(([key]) => !ENVELOPE_ONLY.has(key)),
  );
  const { text, counts } = maskSecrets(JSON.stringify(record));
  const name = `${receivedStamp(ev.receivedAt)}-record-${ev.recordId.slice(0, 8).toLowerCase()}.json`;
  writeAtomic(
    path.join(threadDir(root, ev.identity.insider, ev.thread), name),
    envelopeText(metadata, text),
  );
  return { filed: 1, dropped: 0, masked: counts, notes: [] };
};
