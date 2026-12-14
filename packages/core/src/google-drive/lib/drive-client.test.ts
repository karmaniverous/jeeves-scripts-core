import { describe, expect, it } from 'vitest';

import {
  createDriveClient,
  MAX_PAGES,
  quoteSheetTitle,
} from './drive-client.js';

/** An exec answering by the gog subcommand, recording every call. */
const exec = (answers: Record<string, unknown[]>) => {
  const calls: string[][] = [];
  const run = (args: string[]): string => {
    calls.push(args);
    const key = args
      .slice(args.indexOf('--account') + 2)
      .slice(0, 2)
      .join(' ');
    const queue =
      answers[key] ?? answers[args.find((a) => a in answers) ?? ''] ?? [];
    return JSON.stringify(queue.shift() ?? {});
  };
  return { run, calls };
};

describe('createDriveClient', () => {
  it('downloads and exports to the path gog reports', () => {
    const e = exec({ download: [{ path: '/s/a.bin' }, { path: '/s/a.md' }] });
    const c = createDriveClient('me@example.com', e.run);
    expect(c.downloadTo('F1', '/s/a.dl')).toBe('/s/a.bin');
    expect(c.exportTo('F1', 'md', '/s/a.dl')).toBe('/s/a.md');
    expect(e.calls[0]).toContain('--overwrite');
    expect(e.calls[1]).toEqual(expect.arrayContaining(['--format', 'md']));
  });

  it('pages revisions and keeps the last id, or null when there are none', () => {
    const e = exec({
      revisions: [
        { revisions: [{ id: 'r1' }], nextPageToken: 'p2' },
        { revisions: [] },
        { revisions: [] },
      ],
    });
    const c = createDriveClient('me@example.com', e.run);
    expect(c.latestRevisionId('F1')).toBe('r1');
    expect(e.calls[1]).toEqual(expect.arrayContaining(['--page', 'p2']));
    expect(c.latestRevisionId('F2')).toBeNull();
  });

  it('reads sheet tabs and quoted tab values', () => {
    const e = exec({
      metadata: [{ sheets: [{ properties: { title: "It's" } }] }],
      get: [{ values: [['a']] }],
    });
    const c = createDriveClient('me@example.com', e.run);
    expect(c.sheetTabs('S')).toEqual(["It's"]);
    expect(c.sheetValues('S', "It's")).toEqual([['a']]);
    expect(e.calls[1]).toContain(quoteSheetTitle("It's"));
  });

  it('passes the list, download and feed timeouts to gog, and none by default', () => {
    const opts: unknown[] = [];
    const run = (args: string[], o?: unknown): string => {
      opts.push(o);
      if (args.includes('changes'))
        return JSON.stringify({ changes: [], nextPageToken: 't' });
      return JSON.stringify(
        args.includes('download') ? { path: '/s/a' } : { files: [] },
      );
    };
    const timed = createDriveClient('me@example.com', run, {
      listTimeoutMs: 60_000,
      downloadTimeoutMs: 120_000,
    });
    timed.listSharedWithMe();
    timed.downloadTo('F1', '/s/a');
    timed.listChanges('t');
    createDriveClient('me@example.com', run, {
      listTimeoutMs: 60_000,
      feedTimeoutMs: 600_000,
    }).listChanges('t');
    createDriveClient('me@example.com', run).downloadTo('F1', '/s/a');
    expect(opts).toEqual([
      { timeoutMs: 60_000 },
      { timeoutMs: 120_000 },
      { timeoutMs: 60_000 },
      { timeoutMs: 600_000 },
      undefined,
    ]);
  });

  it('reads the change feed read-only, with --drive for a shared drive', () => {
    const e = exec({
      'drive changes': [
        { startPageToken: 't1' },
        { startPageToken: 't2' },
        { changes: [{ fileId: 'F1', removed: true }], nextPageToken: 't3' },
        { changes: [], newStartPageToken: 't4', nextPageToken: 'x' },
        { changes: [] },
      ],
    });
    const c = createDriveClient('me@example.com', e.run);
    expect(c.changesStartToken()).toBe('t1');
    expect(c.changesStartToken('D1')).toBe('t2');
    expect(c.listChanges('t1')).toEqual({
      changes: [{ fileId: 'F1', removed: true }],
      newStartPageToken: 't3',
    });
    expect(c.listChanges('t3', 'D1').newStartPageToken).toBe('t4');
    expect(() => c.listChanges('t4')).toThrow(/no next start token/);
    expect(e.calls[0]).toEqual([
      '--readonly',
      '--no-input',
      '--account',
      'me@example.com',
      'drive',
      'changes',
      'start-token',
      '--json',
    ]);
    expect(e.calls[1]).toEqual(expect.arrayContaining(['--drive', 'D1']));
    expect(e.calls[2]).toEqual(
      expect.arrayContaining(['--token', 't1', '--all', '--max', '1000']),
    );
    expect(e.calls[2]).not.toContain('--drive');
    expect(e.calls[3]).toEqual(expect.arrayContaining(['--drive', 'D1']));
  });

  it('asks getFile for the given fields', () => {
    const e = exec({ 'drive raw': [{ id: 'F1', name: 'a', mimeType: 'x' }] });
    const c = createDriveClient('me@example.com', e.run);
    c.getFile('F1', undefined, 'id,name,mimeType,trashed');
    expect(e.calls[0]?.slice(-3)).toEqual([
      'F1',
      '--fields',
      'id,name,mimeType,trashed',
    ]);
  });

  it('calls a listing incomplete when a page token repeats or the pages never end', () => {
    const repeat = exec({
      revisions: [
        { revisions: [], nextPageToken: 'p' },
        { revisions: [], nextPageToken: 'p' },
      ],
    });
    expect(() =>
      createDriveClient('me@example.com', repeat.run).latestRevisionId('F'),
    ).toThrow(/did not end after 2 pages/);
    let n = 0;
    const endless = (): string =>
      JSON.stringify({ revisions: [], nextPageToken: `p${String(n++)}` });
    expect(() =>
      createDriveClient('me@example.com', endless).latestRevisionId('F'),
    ).toThrow(/incomplete/);
    expect(n).toBe(MAX_PAGES + 1);
  });
});
