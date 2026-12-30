import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openAgentDb, OpenClawSchemaMismatchError } from './open-agent-db.js';

let dir: string;

const makeDb = (file: string, version: number) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA user_version = ${String(version)}`);
  db.close();
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-db-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('openAgentDb', () => {
  it(
    'refuses an unknown schema version',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'After an OpenClaw update its database is read in the wrong format, and the usage is wrong or empty without an error.',
      },
    },
    () => {
      const file = path.join(dir, 'old.sqlite');
      makeDb(file, 7);
      expect(() => openAgentDb(file)).toThrow(OpenClawSchemaMismatchError);
      expect(() => openAgentDb(file)).toThrow(
        /expected user_version 23, 24, 42 or 48, found 7/,
      );
    },
  );
});
