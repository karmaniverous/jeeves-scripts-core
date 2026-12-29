import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openAgentDb } from './open-agent-db.js';
import { createV23Fixture } from './v23.fixtures.js';

const header = (id: string) =>
  JSON.stringify({ type: 'session', version: 3, id });
const msg = (id: string, text: string) =>
  JSON.stringify({
    type: 'message',
    id,
    message: { role: 'user', content: text },
  });

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-db-v23-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function loadAll(dbPath: string) {
  const agentDb = openAgentDb(dbPath);
  try {
    return agentDb.schema
      .listTranscripts(agentDb.db, agentDb.ctx)
      .map((t) => ({ key: t.cursorKey, maxSeq: t.maxSeq, events: t.load() }))
      .sort((a, b) => a.key.localeCompare(b.key));
  } finally {
    agentDb.close();
  }
}

describe('schema v23 reader', () => {
  it(
    'reads hot (plain + zstd), cold and deleted-archive transcripts',
    {
      meta: {
        harm: 'broken-upgrade',
        catches:
          'The chats of an OpenClaw with database schema 23 can no longer be read.',
      },
    },
    () => {
      const fx = createV23Fixture(root);
      fx.addHotSession(
        'hot',
        [header('hot'), msg('a', 'plain'), msg('b', 'x'.repeat(500))],
        [2],
      );
      fx.addColdSession('cold', [header('cold'), msg('c', 'cold one')]);
      fx.addArchive('gone', [header('gone'), msg('d', 'deleted one')]);
      fx.close();

      const all = loadAll(fx.dbPath);
      expect(all.map((t) => t.key)).toEqual([
        'session:cold',
        'session:gone#g1',
        'session:hot',
      ]);
      const hot = all[2]!;
      expect(hot.maxSeq).toBe(2);
      expect(hot.events.map((e) => e.seq)).toEqual([0, 1, 2]);
      expect(hot.events[2]!.json).toContain('x'.repeat(500));
      expect(all[0]!.events[1]!.json).toContain('cold one');
      expect(all[0]!.maxSeq).toBe(1);
      expect(all[1]!.maxSeq).toBeUndefined();
      expect(all[1]!.events.map((e) => e.seq)).toEqual([0, 1]);
      expect(all[1]!.events[1]!.json).toContain('deleted one');
    },
  );
});
