/**
 * Tests for the schema-42 reader (OpenClaw 2026.11.34): cold transcripts
 * whose emptied rows stay in `transcript_events`, archives split into
 * chunks, and last-turn usage from either. An upgrade between two scans is
 * in scan-openclaw-db.test.ts.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { openAgentDb } from './open-agent-db.js';
import {
  header,
  ms,
  T10,
  T11,
  usage,
  useOpenClawDbRoot,
  user,
} from './openclaw-db.fixtures.js';
import { hashChunkList } from './schema-v42.js';
import {
  type ColdOptions,
  createV42Fixture,
  type V42Fixture,
} from './v42.fixtures.js';

const root = useOpenClawDbRoot();

const EVENTS = [
  header('c'),
  user('one'),
  usage(T10, 1),
  user('two'),
  usage(T11, 20),
  user('three'),
];

/** Load one session's events of a fixture. */
function load(fx: V42Fixture, id = 'c') {
  const agent = openAgentDb(fx.dbPath);
  try {
    return agent.schema
      .listTranscripts(agent.db, agent.ctx)
      .find((t) => t.cursorKey === `session:${id}`)
      ?.load();
  } finally {
    agent.close();
  }
}

/** A session's last-turn usage in a fixture. */
function lastTurn(fx: V42Fixture, id = 'c') {
  const agent = openAgentDb(fx.dbPath);
  try {
    return agent.schema.lastTurnUsage?.(agent.db, agent.ctx, id);
  } finally {
    agent.close();
  }
}

const asEvents = (jsons: string[]) => jsons.map((json, seq) => ({ seq, json }));

describe('schema 42 (#134)', () => {
  it.each<[string, ColdOptions]>([
    ['one file', {}],
    ['one blob', { storage: 'sqlite' }],
    ['chunk files', { chunkSizes: [2, 3, 1] }],
    ['chunk blobs', { chunkSizes: [2, 3, 1], storage: 'sqlite' }],
  ])('reads a cold transcript from %s', (_, options) => {
    const fx = createV42Fixture(root());
    fx.addColdSession('c', EVENTS, options);
    fx.close();

    expect(load(fx)).toEqual(asEvents(EVENTS));
    expect(lastTurn(fx)).toMatchObject({ input: 20, tsMs: ms(T11) });
  });

  it('reads hot sessions and deleted archives as in schema 23', () => {
    const fx = createV42Fixture(root());
    fx.addHotSession('c', EVENTS, [4]);
    fx.addArchive('gone', [header('gone'), usage(T10, 5)]);
    fx.close();

    expect(load(fx)).toEqual(asEvents(EVENTS));
    expect(load(fx, 'gone#g1')).toHaveLength(2);
    expect(lastTurn(fx)).toMatchObject({ input: 20 });
  });

  it('adds rows written after the archive to it', () => {
    const fx = createV42Fixture(root());
    fx.addColdSession('c', EVENTS);
    const later = [usage(T10, 200), usage(T11, 300)];
    const insert = fx.db.prepare(
      "INSERT INTO transcript_events (session_id, seq, event_json, created_at) VALUES ('c', ?, ?, 1)",
    );
    later.forEach((json, i) => insert.run(EVENTS.length + i, json));
    fx.close();

    expect(load(fx)).toEqual(asEvents([...EVENTS, ...later]));
    expect(lastTurn(fx)).toMatchObject({ input: 300 });
  });

  it('has no last turn when a cold chat was reset after it, or had none', () => {
    const fx = createV42Fixture(root());
    const reset = JSON.stringify({ type: 'reset', reason: 'reset' });
    fx.addColdSession('c', [...EVENTS, reset]);
    fx.addColdSession('none', [header('none'), user('one')]);
    fx.close();

    expect(lastTurn(fx)).toBeUndefined();
    expect(lastTurn(fx, 'none')).toBeUndefined();
  });

  it('finds the last turn without reading older chunks', () => {
    const fx = createV42Fixture(root());
    const [oldest] = fx.addColdSession('c', EVENTS, { chunkSizes: [3, 3] });
    fx.close();
    fs.rmSync(path.join(fx.sessionsDir, 'cold', oldest!));

    expect(lastTurn(fx)).toMatchObject({ input: 20 });
    expect(() => load(fx)).toThrow(/ENOENT/);
  });

  it('refuses a chunk list that lost a chunk', () => {
    const fx = createV42Fixture(root());
    fx.addColdSession('c', EVENTS, { chunkSizes: [2, 3, 1] });
    fx.db.exec(
      'DELETE FROM session_transcript_cold_archive_chunks WHERE chunk_index = 1',
    );
    fx.close();

    expect(() => load(fx)).toThrow(/does not match its chunks/);
  });

  it('refuses a changed chunk', () => {
    const fx = createV42Fixture(root());
    const [, second] = fx.addColdSession('c', EVENTS, { chunkSizes: [3, 3] });
    fx.close();
    fs.appendFileSync(path.join(fx.sessionsDir, 'cold', second!), 'x');

    expect(() => load(fx)).toThrow(/failed verification/);
  });

  it('hashes a chunk list as OpenClaw does', () => {
    // Rows and parent hash of a transcript OpenClaw 2026.11.34 split itself.
    const chunk = (sha: string, numbers: number[]) => ({
      chunk_index: numbers[0]!,
      archive_name: `${sha}.jsonl.zst`,
      archive_sha256: sha,
      first_seq: numbers[1]!,
      last_seq: numbers[2]!,
      event_count: numbers[3]!,
      raw_bytes: numbers[4]!,
      archive_bytes: numbers[5]!,
    });
    expect(
      hashChunkList([
        chunk(
          '3a22c8f886d448a3519b46e970094e42e164d1a8fb2e15096545876f4e7b56a2',
          [0, 0, 76, 77, 15788211, 23453172],
        ),
        chunk(
          'e025bef6621a4ef79574fbfc56a1dac544aa8421f2b7c809373b3a19d0af6beb',
          [1, 77, 90, 14, 7046351, 10437181],
        ),
      ]),
    ).toBe('2683a2df095e5beb53a6bf4e5cb26306fa1ed0232fbfe218021d8ce7e1dd3b3c');
  });
});
