import { describe, expect, it } from 'vitest';

import { openAgentDb } from './open-agent-db.js';
import {
  header,
  T10,
  T11,
  usage,
  useOpenClawDbRoot,
  user,
} from './openclaw-db.fixtures.js';
import { createV42Fixture, type V42Fixture } from './v42.fixtures.js';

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
  it(
    'reads hot sessions and deleted archives as in schema 23',
    {
      meta: {
        harm: 'broken-upgrade',
        catches:
          'The chats of an OpenClaw with database schema 42 can no longer be read.',
      },
    },
    () => {
      const fx = createV42Fixture(root());
      fx.addHotSession('c', EVENTS, [4]);
      fx.addArchive('gone', [header('gone'), usage(T10, 5)]);
      fx.close();

      expect(load(fx)).toEqual(asEvents(EVENTS));
      expect(load(fx, 'gone#g1')).toHaveLength(2);
      expect(lastTurn(fx)).toMatchObject({ input: 20 });
    },
  );

  it(
    'refuses a chunk list that lost a chunk',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Part of an archived chat is missing, and its usage is counted as if it were complete.',
      },
    },
    () => {
      const fx = createV42Fixture(root());
      fx.addColdSession('c', EVENTS, { chunkSizes: [2, 3, 1] });
      fx.db.exec(
        'DELETE FROM session_transcript_cold_archive_chunks WHERE chunk_index = 1',
      );
      fx.close();

      expect(() => load(fx)).toThrow(/does not match its chunks/);
    },
  );
});
