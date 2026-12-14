/**
 * @module claude/lib/file-event
 *
 * Files one accepted event under the Claude root (Claude plugin spec §4.13,
 * spec §2.9.2): a transcript chunk's kept records (staging a long line's
 * parts first), or a record. Masks before writing, names each file from the
 * record itself (with Decision 94's fallbacks) and writes atomically, so a
 * retried or parallel run writes the same bytes to the same path. I/O: the
 * filesystem under `root` and, for a long line's parts, under `partsRoot`.
 */

import path from 'node:path';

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

/** The log record types filed (Decision 35); the rest are dropped. */
const KEPT_TYPES = new Set(['user', 'assistant', 'system']);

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
  if (typeof parsed.type !== 'string' || !KEPT_TYPES.has(parsed.type))
    return undefined;
  const stamp = fileStamp(parsed.timestamp);
  const id = hexPrefix(parsed.uuid);
  const why = [stamp ? '' : 'no timestamp', id ? '' : 'no uuid']
    .filter(Boolean)
    .join(', ');
  return {
    messageJson: text,
    name: `${stamp ?? receivedStamp(receivedAt)}-${id ?? lineHash(text)}`,
    ...(why && { why }),
  };
};

/**
 * File a transcript chunk's kept records, staging a part first.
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
  let lines = ev.lines;
  let staged: string | undefined;
  if (ev.part) {
    const agent = ev.agentId ? segment(ev.agentId) : 'main';
    staged = partsDir(parts, agent, ev.offset);
    const line = stagePart(
      staged,
      ev.part.index,
      ev.part.of,
      ev.lines.join(''),
    );
    if (line === undefined) {
      out.staged = `${agent}/${String(ev.offset)}/${String(ev.part.index)}`;
      out.notes.push(...dropStaleParts(parts, now));
      return out;
    }
    lines = [line];
  }
  const fileDir = ev.agentId
    ? path.join(dir, `agent-${segment(ev.agentId)}`)
    : dir;
  for (const raw of lines) {
    const placed = placeLine(raw, ev.receivedAt, out);
    if (!placed) {
      out.dropped++;
      continue;
    }
    const file = path.join(fileDir, `${placed.name}.json`);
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
