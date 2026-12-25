/**
 * @module openclaw-db/v42.fixtures
 *
 * Test-only builder for an OpenClaw agent DB using the REAL schema-42 DDL.
 * It is the schema-23 builder but for cold sessions, which keep their
 * `transcript_events` rows, most without a payload, and can be split into
 * chunks.
 */

import fs from 'node:fs';
import path from 'node:path';

import { hashChunkList } from './schema-v42.js';
import {
  createV23Fixture,
  NAVIGATION_JSON,
  sha256,
  type V23Fixture,
  zstd,
} from './v23.fixtures.js';
import { V42_DDL } from './v42-ddl.fixtures.js';

/** How a cold session is archived. */
export interface ColdOptions {
  /** Events per chunk; one archive without chunks when absent. */
  chunkSizes?: number[];
  storage?: 'file' | 'sqlite';
}

/** Handle to a schema-42 fixture DB. */
export interface V42Fixture extends Omit<V23Fixture, 'addColdSession'> {
  /** Add a session and archive it; returns its archive file names. */
  addColdSession: (
    id: string,
    events: string[],
    options?: ColdOptions,
  ) => string[];
}

/** Create a schema-42 fixture DB. */
export function createV42Fixture(root: string): V42Fixture {
  const base = createV23Fixture(root, 42, V42_DDL);
  const { db } = base;

  const addColdSession: V42Fixture['addColdSession'] = (
    id,
    events,
    { chunkSizes, storage = 'file' } = {},
  ) => {
    base.addHotSession(id, events);
    let first = 0;
    const parts = (chunkSizes ?? [events.length]).map((size, index) => {
      const range = events.slice(first, first + size);
      const records = [
        { kind: 'header', version: 1, sessionId: id, generation: 'g1' },
        ...range.map((event_json, i) => ({
          kind: 'event',
          row: { seq: first + i, event_json, created_at: 1 },
        })),
      ];
      const bytes = zstd(
        Buffer.from(records.map((r) => JSON.stringify(r)).join('\n') + '\n'),
      );
      const hash = sha256(bytes);
      const part = {
        chunk_index: index,
        archive_name: `${hash}.jsonl.zst`,
        archive_sha256: hash,
        first_seq: first,
        last_seq: first + size - 1,
        event_count: size,
        raw_bytes: Buffer.byteLength(range.join('\n')),
        archive_bytes: bytes.length,
      };
      first += size;
      if (storage === 'file')
        fs.writeFileSync(
          path.join(base.sessionsDir, 'cold', part.archive_name),
          bytes,
        );
      return { part, blob: storage === 'sqlite' ? bytes : null };
    });

    const chunked = chunkSizes !== undefined;
    const list = parts.map(({ part }) => part);
    const hash = chunked ? hashChunkList(list) : list[0]!.archive_sha256;
    // A chunked archive's own blob is empty: the bytes are in its chunks.
    const blob = chunked && storage === 'sqlite' ? Buffer.alloc(0) : null;
    db.prepare(
      "INSERT INTO session_transcript_cold_archives (session_id, generation, archive_name, archive_sha256, event_count, raw_bytes, archive_bytes, last_seq, archived_at, storage, archive_blob) VALUES (?, 'g1', ?, ?, ?, ?, ?, ?, 1, ?, ?)",
    ).run(
      id,
      `${hash}.jsonl.zst`,
      hash,
      events.length,
      list.reduce((n, p) => n + p.raw_bytes, list.length - 1),
      list.reduce((n, p) => n + p.archive_bytes, 0),
      events.length - 1,
      storage,
      blob ?? parts[0]!.blob,
    );
    if (chunked)
      for (const { part, blob } of parts)
        db.prepare(
          'INSERT INTO session_transcript_cold_archive_chunks (session_id, chunk_index, archive_name, archive_sha256, first_seq, last_seq, event_count, raw_bytes, archive_bytes, archive_blob) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(id, ...Object.values(part), blob);
    // OpenClaw keeps the session header's text and empties the other rows.
    db.prepare(
      'UPDATE transcript_events SET event_json = NULL, navigation_json = ? WHERE session_id = ? AND seq > 0',
    ).run(NAVIGATION_JSON, id);
    return list.map((p) => p.archive_name);
  };

  return { ...base, addColdSession };
}
