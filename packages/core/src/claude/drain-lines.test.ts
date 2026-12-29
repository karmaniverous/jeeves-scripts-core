import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  stdinEvent,
  values,
} from '@karmaniverous/jeeves-server-claude/contracts/fixtures';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { claudeDrain } from './drain.js';

let root: string;
let partsRoot: string;
let out: string[];
let err: string[];
const { INSIDER, SESSION_ID } = values;
const thread = () => path.join(root, INSIDER, SESSION_ID);

const run = (lines: string[], over: object = {}) =>
  claudeDrain(
    { root },
    {
      configuredRoot: () => undefined,
      partsRoot: () => partsRoot,
      readBody: () =>
        Promise.resolve({ ...stdinEvent.valid.transcript, lines, ...over }),
      now: () => Date.parse('2026-12-14T06:00:00Z'),
      log: (line) => out.push(line),
      warn: (line) => err.push(line),
    },
  );
const filed = (): string[] =>
  fs.existsSync(thread()) ? fs.readdirSync(thread()).sort() : [];
const message = (name: string): unknown =>
  (
    JSON.parse(fs.readFileSync(path.join(thread(), name), 'utf8')) as {
      message: unknown;
    }
  ).message;

const rec = (o: object) =>
  JSON.stringify({
    uuid: 'aaaaaaaa-0000-4000-8000-000000000000',
    timestamp: '2026-12-14T05:00:00.000Z',
    ...o,
  });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lines-'));
  partsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-lparts-'));
  out = [];
  err = [];
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(partsRoot, { recursive: true, force: true });
});

describe('claudeDrain lines', () => {
  it(
    'masks secrets before writing and counts them by kind',
    {
      meta: {
        harm: 'secrets',
        catches: 'Keys and tokens in a conversation are saved in plain text.',
      },
    },
    async () => {
      const token = `ghp_${'a'.repeat(30)}`;
      await run([rec({ type: 'user', content: `use ${token}` })]);
      const [name] = filed();
      expect(message(name!)).toMatchObject({
        content: 'use [REDACTED:github]',
      });
      expect(fs.readFileSync(path.join(thread(), name!), 'utf8')).not.toContain(
        token,
      );
      expect(JSON.parse(out[0]!)).toMatchObject({ masked: { github: 1 } });
    },
  );

  it(
    "masks a record's fields too",
    {
      meta: {
        harm: 'secrets',
        catches:
          "Keys and tokens in a record's title or summary are saved in plain text.",
      },
    },
    async () => {
      const token = `ghp_${'b'.repeat(30)}`;
      await claudeDrain(
        { root },
        {
          configuredRoot: () => undefined,
          partsRoot: () => partsRoot,
          readBody: () =>
            Promise.resolve({
              ...stdinEvent.valid.recordByGrant,
              body: `key ${token}`,
            }),
          now: () => 0,
          log: (line) => out.push(line),
          warn: (line) => err.push(line),
        },
      );
      const [name] = filed();
      expect(message(name!)).toMatchObject({ body: 'key [REDACTED:github]' });
      expect(JSON.parse(out[0]!)).toMatchObject({ masked: { github: 1 } });
    },
  );
});
