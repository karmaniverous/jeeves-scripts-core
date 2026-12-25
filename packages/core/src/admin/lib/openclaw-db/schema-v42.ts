/**
 * @module openclaw-db/schema-v42
 *
 * OpenClaw agent-DB schema 42 (OpenClaw 2026.11.34). Hot transcripts,
 * deleted/reset archives, session metadata and usage fields read as in
 * schema 23, so this module reuses that reader and replaces only how a cold
 * transcript is read. Two things changed there:
 *
 * - **Rows stay behind.** Archiving a transcript keeps its
 *   `transcript_events` rows for navigation, with neither `event_json` nor
 *   `event_zstd` (schema 23 deleted them). The upgrade adds such rows for
 *   transcripts archived earlier. Their text is only in the cold archive.
 * - **Chunks.** A large transcript is split over
 *   `session_transcript_cold_archive_chunks`. Its
 *   `session_transcript_cold_archives` row then holds totals, and its
 *   `archive_sha256` covers the chunk list instead of a file.
 *
 * So the archive is the source for a cold transcript, up to its `last_seq`.
 * Read-only.
 */

import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

import { schemaV23 } from './schema-v23.js';
import {
  COLD_ROW_COLUMNS,
  type ColdRow,
  decodeEventRow,
  readColdEvents,
} from './schema-v23-payloads.js';
import { firstUsage, lastTurnUsageV23 } from './schema-v23-usage.js';
import type {
  OpenClawDbSchema,
  SchemaContext,
  TranscriptEvent,
} from './types.js';

/** One `session_transcript_cold_archive_chunks` row, without its blob. */
interface ChunkRow {
  chunk_index: number;
  archive_name: string;
  archive_sha256: string;
  first_seq: number;
  last_seq: number;
  event_count: number;
  raw_bytes: number;
  archive_bytes: number;
}

type HotRow = Parameters<typeof decodeEventRow>[0] & { seq: number };

/** The hash OpenClaw stores in the parent row for a list of chunks. */
export function hashChunkList(chunks: readonly ChunkRow[]): string {
  const list = chunks.map((c) => [
    c.chunk_index,
    c.archive_name,
    c.archive_sha256,
    c.first_seq,
    c.last_seq,
    c.event_count,
    c.raw_bytes,
    c.archive_bytes,
  ]);
  return createHash('sha256').update(JSON.stringify(list)).digest('hex');
}

/** A cold transcript's chunks in order, verified against its parent row. */
function readChunkList(db: DatabaseSync, parent: ColdRow): ChunkRow[] {
  const chunks = db
    .prepare(
      'SELECT chunk_index, archive_name, archive_sha256, first_seq, last_seq, event_count, raw_bytes, archive_bytes FROM session_transcript_cold_archive_chunks WHERE session_id = ? ORDER BY chunk_index',
    )
    .all(parent.session_id) as unknown as ChunkRow[];
  if (chunks.length > 0 && hashChunkList(chunks) !== parent.archive_sha256)
    throw new Error(
      `Cold archive ${parent.archive_name} does not match its chunks`,
    );
  return chunks;
}

/** A cold transcript's events, newest first, one archive file at a time. */
function* coldNewestFirst(
  db: DatabaseSync,
  ctx: SchemaContext,
  parent: ColdRow,
): Generator<TranscriptEvent> {
  // Rows past the archive are not in it; one without a payload throws.
  const later = db
    .prepare(
      'SELECT seq, event_json, event_zstd, event_utf8_bytes FROM transcript_events WHERE session_id = ? AND seq > ? ORDER BY seq DESC',
    )
    .iterate(parent.session_id, parent.last_seq) as Iterable<HotRow>;
  for (const row of later) yield { seq: row.seq, json: decodeEventRow(row) };

  const chunks = readChunkList(db, parent);
  if (chunks.length === 0) {
    yield* readColdEvents(parent, ctx).reverse();
    return;
  }
  const blob = db.prepare(
    'SELECT archive_blob FROM session_transcript_cold_archive_chunks WHERE session_id = ? AND chunk_index = ?',
  );
  for (const chunk of chunks.reverse()) {
    const { archive_blob } = blob.get(
      parent.session_id,
      chunk.chunk_index,
    ) as Pick<ColdRow, 'archive_blob'>;
    yield* readColdEvents({ ...parent, ...chunk, archive_blob }, ctx).reverse();
  }
}

function* jsonOf(events: Iterable<TranscriptEvent>): Generator<string> {
  for (const { json } of events) yield json;
}

/** The cold-archive row of a session, when its transcript is cold. */
function coldRow(db: DatabaseSync, sessionId: string): ColdRow | undefined {
  return db
    .prepare(
      `SELECT ${COLD_ROW_COLUMNS} FROM session_transcript_cold_archives WHERE session_id = ?`,
    )
    .get(sessionId) as ColdRow | undefined;
}

/** OpenClaw agent-DB schema 42 reader. */
export const schemaV42: OpenClawDbSchema = {
  version: 42,
  listTranscripts: (db, ctx) => {
    const ids = db
      .prepare('SELECT session_id FROM session_transcript_cold_archives')
      .all() as { session_id: string }[];
    const cold = new Map(
      ids.map(({ session_id: id }) => [`session:${id}`, id]),
    );
    return schemaV23.listTranscripts(db, ctx).map((ref) => {
      const id = cold.get(ref.cursorKey);
      if (id === undefined) return ref;
      const load = () => {
        const row = coldRow(db, id);
        return row ? [...coldNewestFirst(db, ctx, row)].reverse() : ref.load();
      };
      return { ...ref, load };
    });
  },
  lastTurnUsage: (db, ctx, sessionId) => {
    const row = coldRow(db, sessionId);
    if (!row) return lastTurnUsageV23(db, ctx, sessionId);
    const newest = firstUsage(jsonOf(coldNewestFirst(db, ctx, row)));
    return newest.kind === 'usage' ? newest.usage : undefined;
  },
};
