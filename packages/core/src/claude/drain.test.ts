import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  filedEnvelope,
  stdinEvent,
  values,
} from '@karmaniverous/jeeves-server-claude/contracts/fixtures';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { claudeDrain, type ClaudeDrainDeps } from './drain.js';
import { threadPartsDir } from './lib/parts.js';

let root: string;
let partsRoot: string;
let out: string[];
let err: string[];

const deps = (body: unknown, over: Partial<ClaudeDrainDeps> = {}) => ({
  configuredRoot: () => root,
  partsRoot: () => partsRoot,
  readBody: () => Promise.resolve(body),
  now: () => Date.parse('2026-12-14T06:00:00Z'),
  log: (line: string) => out.push(line),
  warn: (line: string) => err.push(line),
  ...over,
});
const run = (body: unknown, over: Partial<ClaudeDrainDeps> = {}, r = '') =>
  claudeDrain({ root: r }, deps(body, over));

/** Every file under `root`, relative, sorted. */
const files = (): string[] =>
  (fs.readdirSync(root, { recursive: true }) as string[])
    .filter((f) => fs.statSync(path.join(root, f)).isFile())
    .map((f) => f.split(path.sep).join('/'))
    .sort();
const read = (rel: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const result = (): Record<string, unknown> =>
  JSON.parse(out.at(-1) ?? '{}') as Record<string, unknown>;

const { INSIDER, PARTICIPANT, SESSION_ID, LOG_LINE } = values;
const MAIN = `${INSIDER}/${SESSION_ID}/20261214T052959001Z-3c4d5e6f.json`;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-root-'));
  partsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-parts-'));
  out = [];
  err = [];
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(partsRoot, { recursive: true, force: true });
});

describe('claudeDrain', () => {
  it(
    'files a transcript record as the contract envelope, the line byte for byte',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A conversation line is changed when it is saved.',
      },
    },
    async () => {
      await run(stdinEvent.valid.transcript);
      expect(files()).toEqual([MAIN]);
      expect(read(MAIN)).toEqual(filedEnvelope.valid.byKey);
      expect(fs.readFileSync(path.join(root, MAIN), 'utf8')).toContain(
        `"message":${LOG_LINE}}`,
      );
      expect(result()).toEqual({
        type: 'jeeves.claude.transcript',
        filed: 1,
        dropped: 0,
        masked: {},
      });
    },
  );

  it(
    'files a cloud session under the participant, rule email',
    {
      meta: {
        harm: 'access',
        catches:
          "A person's conversation is filed under someone else, who can then read it.",
      },
    },
    async () => {
      await run(stdinEvent.valid.cloudWithParticipant);
      const [file] = files();
      expect(file?.startsWith(`${PARTICIPANT}/`)).toBe(true);
      expect(read(file!)).toEqual(filedEnvelope.valid.byEmail);
    },
  );

  it(
    'refuses an event without an identity and files nothing',
    {
      meta: {
        harm: 'access',
        catches:
          'A transcript that does not say whose it is gets filed anyway.',
      },
    },
    async () => {
      await run(stdinEvent.invalid.withoutIdentity);
      expect(files()).toEqual([]);
      expect(err[0]).toMatch(/^\[claude-drain\] refused: .*; nothing filed$/);
      expect(out).toEqual([]);
    },
  );

  it(
    'assembles a long line from parts out of order and removes them',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A long line that arrives in parts is saved incomplete or in the wrong order.',
      },
    },
    async () => {
      const { part } = stdinEvent.valid;
      const second = {
        ...part,
        lines: [LOG_LINE.slice(40)],
        part: { index: 1, of: 2 },
      };
      await run(second);
      expect(result()).toMatchObject({ filed: 0, staged: 'main/4096/1' });
      await run(part);
      expect(files()).toEqual([MAIN]);
      expect(read(MAIN)).toEqual(filedEnvelope.valid.byKey);
      expect(
        fs.existsSync(
          path.join(
            threadPartsDir(partsRoot, root, INSIDER, SESSION_ID),
            'main',
            '4096',
          ),
        ),
      ).toBe(false);
    },
  );
});
