/**
 * claude-drain against the published contract fixtures: what it files and
 * where, the envelope byte for byte, refusals, the root and its override,
 * and idempotent re-runs.
 */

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

const { INSIDER, PARTICIPANT, SESSION_ID, AGENT_ID, LOG_LINE } = values;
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
  it('files a transcript record as the contract envelope, the line byte for byte', async () => {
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
  });

  it('files a cloud session under the participant, rule email', async () => {
    await run(stdinEvent.valid.cloudWithParticipant);
    const [file] = files();
    expect(file?.startsWith(`${PARTICIPANT}/`)).toBe(true);
    expect(read(file!)).toEqual(filedEnvelope.valid.byEmail);
  });

  it('files a transcript sent with a pass from a connected app under its insider, rule grant', async () => {
    await run(stdinEvent.valid.transcriptByPass);
    expect(files()).toEqual([MAIN]);
    expect(read(MAIN)).toEqual(filedEnvelope.valid.byPass);
  });

  it('files a transcript sent with a pass that came from an MCP key with rule key', async () => {
    const { transcriptByPass } = stdinEvent.valid;
    await run({
      ...transcriptByPass,
      identity: { ...transcriptByPass.identity, via: 'mcpKey' },
    });
    expect(read(MAIN)).toMatchObject({
      metadata: {
        participantRule: 'key',
        credential: { insider: INSIDER, via: 'mcpKey', keyVia: 'pass' },
      },
    });
  });

  it.each([
    ['rows', stdinEvent.valid.transcript],
    ['part of a long row', stdinEvent.valid.part],
  ])("files and stages nothing of a subagent's %s", async (_name, chunk) => {
    await run({ ...chunk, agentId: AGENT_ID });
    expect(files()).toEqual([]);
    expect(fs.readdirSync(partsRoot)).toEqual([]);
    expect(result()).toMatchObject({ filed: 0, dropped: 1 });
  });

  const RECORD = `${INSIDER}/${SESSION_ID}/20261214T053000123Z-record-0b9e6c4a.json`;

  it('files a record by grant under the insider as the contract envelope', async () => {
    await run(stdinEvent.valid.recordByGrant);
    expect(files()).toEqual([RECORD]);
    expect(read(RECORD)).toEqual(filedEnvelope.valid.record);
  });

  it('files a record sent with an MCP key under the insider, rule key', async () => {
    await run(stdinEvent.valid.recordByMcpKey);
    expect(read(RECORD)).toEqual({
      ...filedEnvelope.valid.record,
      metadata: {
        ...filedEnvelope.valid.record.metadata,
        participantRule: 'key',
        credential: { insider: INSIDER, via: 'mcpKey' },
      },
    });
  });

  it('writes the same bytes to the same path on a retry', async () => {
    await run(stdinEvent.valid.transcript);
    const first = fs.readFileSync(path.join(root, MAIN));
    await run(stdinEvent.valid.transcript);
    expect(files()).toEqual([MAIN]);
    expect(fs.readFileSync(path.join(root, MAIN))).toEqual(first);
  });

  it.each(Object.entries(stdinEvent.invalid))(
    'refuses %s and files nothing',
    async (_name, body) => {
      await run(body);
      expect(files()).toEqual([]);
      expect(err[0]).toMatch(/^\[claude-drain\] refused: .*; nothing filed$/);
      expect(out).toEqual([]);
    },
  );

  it('skips with one line when claude.root is not set', async () => {
    await run(stdinEvent.valid.transcript, { configuredRoot: () => undefined });
    expect(err).toEqual([
      '[claude-drain] skip: claude.root is not set; nothing filed',
    ]);
  });

  it('files under --root over claude.root, and fails on a relative --root', async () => {
    const other = path.join(root, 'other');
    await run(stdinEvent.valid.transcript, {}, other);
    expect(files()).toEqual([`other/${MAIN}`]);
    await expect(
      run(stdinEvent.valid.transcript, {}, 'rel/dir'),
    ).rejects.toThrow('--root must be an absolute path: rel/dir');
  });

  it('stages a part outside the Claude root', async () => {
    await run(stdinEvent.valid.part);
    expect(result()).toMatchObject({ staged: 'main/4096/0' });
    expect(files()).toEqual([]);
    const staged = path.join(
      threadPartsDir(partsRoot, root, INSIDER, SESSION_ID),
      'main',
      '4096',
      '0',
    );
    expect(fs.existsSync(staged)).toBe(true);
  });

  it('assembles a long line from parts out of order and removes them', async () => {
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
  });
});
