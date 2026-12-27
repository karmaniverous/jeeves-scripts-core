/**
 * claude-drain on a chunk's lines: the conversation only, secrets masked before
 * writing, Decision 94's fallback names (logged), and stale parts dropped.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  stdinEvent,
  values,
} from '@karmaniverous/jeeves-server-claude/contracts/fixtures';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { claudeDrain } from './drain.js';
import { lineHash } from './lib/names.js';
import { threadPartsDir } from './lib/parts.js';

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
  const row = (n: number, type: string, content: unknown) =>
    rec({
      type,
      uuid: `${String(n).repeat(8)}-0000-4000-8000-000000000000`,
      message: { content },
    });

  it('files the conversation and drops the rest', async () => {
    const call = { type: 'tool_use', name: 'Bash', input: {} };
    const text = { type: 'text', text: 'Looking.' };
    const whole = row(0, 'user', 'Hello').replace('{', '{  ');
    await run([
      whole,
      row(1, 'assistant', [text, call]),
      row(2, 'assistant', [call]),
      row(3, 'system', 'x'),
      row(4, 'last-prompt', 'x'),
    ]);
    const names = filed();
    expect(names).toEqual([
      '20261214T050000000Z-00000000.json',
      '20261214T050000000Z-11111111.json',
    ]);
    expect(fs.readFileSync(path.join(thread(), names[0]!), 'utf8')).toContain(
      `"message":${whole}}`,
    );
    expect(message(names[1]!)).toMatchObject({ message: { content: [text] } });
    expect(JSON.parse(out[0]!)).toMatchObject({ filed: 2, dropped: 3 });
  });

  it('masks secrets before writing and counts them by kind', async () => {
    const token = `ghp_${'a'.repeat(30)}`;
    await run([rec({ type: 'user', content: `use ${token}` })]);
    const [name] = filed();
    expect(message(name!)).toMatchObject({ content: 'use [REDACTED:github]' });
    expect(fs.readFileSync(path.join(thread(), name!), 'utf8')).not.toContain(
      token,
    );
    expect(JSON.parse(out[0]!)).toMatchObject({ masked: { github: 1 } });
  });

  it('names a record without uuid or timestamp by its hash and receivedAt, and logs it', async () => {
    const line = JSON.stringify({ type: 'user', text: 'hi' });
    await run([line]);
    const name = `20261214T053000123Z-${lineHash(line)}.json`;
    expect(filed()).toEqual([name]);
    expect(err).toEqual([
      `[claude-drain] fallback name (no timestamp, no uuid): ${path.join(INSIDER, SESSION_ID, name)}`,
    ]);
  });

  it('files a line that is not a JSON object as unparsed', async () => {
    await run(['not json {', '[1,2]']);
    const names = filed();
    expect(names).toHaveLength(2);
    expect(names.map(message).sort()).toEqual([
      { unparsed: '[1,2]' },
      { unparsed: 'not json {' },
    ]);
    expect(err.filter((l) => l.includes('not a JSON object'))).toHaveLength(2);
  });

  it('drops a stale incomplete line on a later run under the thread', async () => {
    const stale = path.join(
      threadPartsDir(partsRoot, root, INSIDER, SESSION_ID),
      'main',
      '0',
    );
    fs.mkdirSync(stale, { recursive: true });
    fs.writeFileSync(
      path.join(stale, '0'),
      JSON.stringify({ of: 2, text: 'x' }),
    );
    const old = Date.parse('2026-12-01T00:00:00Z') / 1000;
    fs.utimesSync(path.join(stale, '0'), old, old);
    await run([rec({ type: 'user' })]);
    expect(fs.existsSync(stale)).toBe(false);
    expect(err).toContain(
      '[claude-drain] dropped stale parts of line main/0 (1 of 2): never assembled, or resent after the line was filed',
    );
  });

  it("masks a record's fields too", async () => {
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
  });
});
