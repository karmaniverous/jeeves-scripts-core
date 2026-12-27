/**
 * claude-prune: what the report lists, and that --delete removes only the
 * files of the confirmed list, while each still is what the list says.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseRunnableArgs } from '@karmaniverous/jeeves';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useConfigFile } from '../config/config-file.test-helper.js';
import { claudePrune, claudePruneDeps, claudePruneFlags } from './prune.js';

let base: string;
let root: string;
let list: string;
let out: string[];
let err: string[];

const THREAD = 'jane@example.com/thread-1';
const row = (n: number, dir = THREAD) =>
  `${dir}/20261214T05000000${String(n)}Z-${String(n).repeat(8)}.json`;
const put = (rel: string, message: unknown) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ v: 1, metadata: {}, message }));
};
const has = (rel: string) => fs.existsSync(path.join(root, rel));
const run = (...args: string[]): Record<string, unknown> => {
  claudePrune(parseRunnableArgs(args, claudePruneFlags), {
    configuredRoot: () => root,
    defaultList: () => list,
    log: (line) => out.push(line),
    warn: (line) => err.push(line),
  });
  return JSON.parse(out.at(-1) ?? '{}') as Record<string, unknown>;
};

const said = (content: unknown) => ({
  type: 'assistant',
  message: { content },
});
const tool = said([{ type: 'tool_use', name: 'Bash' }]);

const AGENT = `${THREAD}/agent-a1`;
const RECORD = `${THREAD}/20261214T050000000Z-record-0b9e6c4a.json`;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-prune-'));
  root = path.join(base, 'root');
  list = path.join(base, 'state', 'list.jsonl');
  out = [];
  err = [];
  put(row(1), said([{ type: 'text', text: 'Hello' }]));
  put(row(2), tool);
  put(row(3), tool);
  put(row(4), said([{ type: 'text', text: 'Both' }, { type: 'tool_use' }]));
  put(row(5), { unparsed: 'x' });
  put(row(6), 'no message');
  put(row(0), { type: 'from-a-later-version' });
  put(`${THREAD}/.meta/archive/0.json`, 'names no row');
  put(row(7, AGENT), said([{ type: 'text', text: 'Report' }]));
  put(RECORD, { recordId: 'r' });
  fs.writeFileSync(path.join(root, row(8)), 'not json');
  put(`${THREAD}/.meta/meta.json`, { source: path.basename(row(3)) });
});
afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('claude-prune, the report', () => {
  it('counts what goes and stays, lists what goes, and deletes nothing', () => {
    const report = run();
    expect(report).toMatchObject({
      listed: 2,
      goes: { 'tool call': 1, subagent: 1 },
      stays: {
        conversation: 1,
        'conversation in part': 1,
        'named by a summary': 1,
        'not recognised': 4,
      },
      list,
    });
    const lines = fs.readFileSync(list, 'utf8').trim().split('\n');
    expect(lines.map((l) => (JSON.parse(l) as { path: string }).path)).toEqual([
      row(2),
      row(7, AGENT),
    ]);
    const size = (rel: string) => fs.statSync(path.join(root, rel)).size;
    expect(report.bytes).toBe(size(row(2)) + size(row(7, AGENT)));
    expect(has(row(2))).toBe(true);
  });

  it('writes the list where --list says', () => {
    const other = path.join(base, 'other.jsonl');
    run('--list', other);
    expect(fs.existsSync(other)).toBe(true);
    expect(fs.existsSync(list)).toBe(false);
  });

  it('writes over an earlier list, and over nothing else', () => {
    run();
    expect(run()).toMatchObject({ listed: 2 });
    const config = path.join(base, 'config.json');
    fs.writeFileSync(config, '{}');
    expect(() => run('--list', config)).toThrow('Not a list of claude-prune');
    fs.writeFileSync(config, '\n{}');
    expect(() => run('--list', config)).toThrow('Not a list of claude-prune');
  });
});

/** Move the thread out of the root, and leave a link to it. */
const linkThread = (): string => {
  const outside = path.join(base, 'outside');
  fs.renameSync(path.join(root, THREAD), outside);
  fs.symlinkSync(outside, path.join(root, THREAD), 'junction');
  return outside;
};

describe('claude-prune, what it finds', () => {
  it('keeps every row of a time a summary gives alone, wherever the summary is', () => {
    put('.meta/meta.json', { rows: '20261214T050000002Z-*.json' });
    put(`${THREAD}/.meta/meta.json`, { row: '20261214T050000007Z' });
    expect(run()).toMatchObject({
      listed: 1,
      goes: { 'tool call': 1 },
      stays: { 'named by a summary': 2 },
    });
  });

  it('lists nothing that only a link leads to', () => {
    linkThread();
    expect(run()).toMatchObject({ listed: 0, stays: {} });
    expect(run()).toMatchObject({ listed: 0 }); // over the empty list
  });

  it('stops when a summary is behind a link', () => {
    const summary = path.join(root, THREAD, '.meta');
    fs.renameSync(summary, path.join(base, 'summary'));
    fs.symlinkSync(path.join(base, 'summary'), summary, 'junction');
    expect(() => run()).toThrow("A summary behind a link can't be read");
  });
});

describe('claude-prune --delete', () => {
  const confirmed = () => ['--delete', '--confirm', String(run().sha256)];

  it("deletes the list's files and an agent's emptied folder, nothing else", () => {
    expect(run(...confirmed())).toEqual({
      deleted: 2,
      gone: 0,
      changed: 0,
      named: 0,
      left: 0,
      failed: [],
    });
    expect(has(row(2))).toBe(false);
    expect(has(AGENT)).toBe(false);
    for (const rel of [row(1), row(3), row(4), row(5), row(6), row(8), RECORD])
      expect(has(rel)).toBe(true);
  });

  it('goes on where a limited run stopped', () => {
    const args = confirmed();
    expect(run(...args, '--limit', '1')).toMatchObject({ deleted: 1, left: 1 });
    expect(has(AGENT)).toBe(true);
    expect(run(...args)).toMatchObject({ deleted: 1, gone: 1, left: 0 });
  });

  it('keeps a file that changed, and one that a summary names by now', () => {
    const args = confirmed();
    put(row(2), said([{ type: 'text', text: 'New' }]));
    put(`${THREAD}/.meta/archive/1.json`, path.basename(row(7)));
    expect(run(...args)).toMatchObject({ deleted: 0, changed: 1, named: 1 });
    expect(has(row(2)) && has(row(7, AGENT))).toBe(true);
  });

  it("removes an agent's folder that an earlier run left empty", () => {
    const args = confirmed();
    fs.rmSync(path.join(root, row(7, AGENT)));
    expect(run(...args)).toMatchObject({ deleted: 1, gone: 1 });
    expect(has(AGENT)).toBe(false);
  });

  it("keeps an agent's folder that still holds a file", () => {
    const args = confirmed();
    put(row(9, AGENT), tool);
    run(...args);
    expect(has(row(9, AGENT))).toBe(true);
  });

  it('refuses a list other than the one confirmed', () => {
    const args = confirmed();
    fs.appendFileSync(list, '\n');
    expect(() => run(...args)).toThrow("--confirm doesn't match");
    expect(has(row(2))).toBe(true);
  });

  it('goes on past a file it cannot delete, and says which', () => {
    const args = confirmed();
    const rm = vi.spyOn(fs, 'rmSync').mockImplementationOnce(() => {
      throw new Error('EBUSY');
    });
    expect(run(...args)).toMatchObject({
      deleted: 1,
      failed: [{ path: row(2), why: 'EBUSY' }],
    });
    rm.mockRestore();
    expect(run(...args)).toMatchObject({ deleted: 1, gone: 1, failed: [] });
  });

  it('counts a listed file that only a link leads to as gone', () => {
    const args = confirmed();
    const outside = linkThread();
    expect(run(...args)).toMatchObject({ deleted: 0, gone: 2 });
    expect(fs.existsSync(path.join(outside, path.basename(row(2))))).toBe(true);
  });

  it.each([
    RECORD,
    `${THREAD}/.meta/meta.json`,
    `../${row(1)}`,
    row(1, '../x'),
    row(1, 'a/..'),
    `a\\..\\${row(1)}`,
  ])('refuses a list that names %s', (rel) => {
    fs.mkdirSync(path.dirname(list), { recursive: true });
    const entry = { path: rel, sha256: '0'.repeat(64), why: 'x' };
    fs.writeFileSync(list, JSON.stringify(entry));
    const sha = /is ([0-9a-f]{64})/;
    let actual = '';
    try {
      run('--delete', '--confirm', 'x');
    } catch (e) {
      actual = sha.exec(String(e))?.[1] ?? '';
    }
    expect(() => run('--delete', '--confirm', actual)).toThrow(
      `Not a filed row: ${rel}`,
    );
  });

  it.each([
    [['--delete'], '--delete needs --confirm'],
    [['--delete', '--confirm', 'x', '--limit', '0'], '--limit must be'],
    [['--root', 'rel'], '--root must be an absolute path'],
    [['--list', 'rel'], '--list must be an absolute path'],
  ])('refuses %j', (args, message) => {
    expect(() => run(...args)).toThrow(message);
  });
});

describe('claude-prune, configuration', () => {
  const write = useConfigFile();

  it('skips when claude.root is not set', () => {
    claudePrune(parseRunnableArgs([], claudePruneFlags), {
      configuredRoot: () => undefined,
      defaultList: () => list,
      log: (line) => out.push(line),
      warn: (line) => err.push(line),
    });
    expect(err).toEqual([
      '[claude-prune] skip: claude.root is not set; nothing done',
    ]);
    expect(out).toEqual([]);
  });

  it('takes the root and the state directory from the config', () => {
    write({ claude: { root: '/base/claude' }, paths: { stateDir: '/base/s' } });
    const deps = claudePruneDeps();
    expect(deps.configuredRoot()).toBe('/base/claude');
    expect(deps.defaultList()).toBe(
      path.join('/base/s', 'claude', 'prune-list.jsonl'),
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    deps.log('a');
    deps.warn('b');
    expect(log).toHaveBeenCalledWith('a');
    expect(error).toHaveBeenCalledWith('b');
    vi.restoreAllMocks();
  });
});
