import { describe, expect, it } from 'vitest';

import {
  isNotFound,
  readFeed,
  reduceChanges,
  resolveChanges,
  TokenInvalidError,
} from './changes.js';

const failing = (message: string) => ({
  listChanges: () => {
    throw new Error(message);
  },
});

describe('readFeed', () => {
  it('passes the shared drive, and calls a rejected token TokenInvalidError', () => {
    const seen: unknown[] = [];
    const ok = {
      listChanges: (t: string, d?: string) => {
        seen.push([t, d]);
        return { changes: [], newStartPageToken: 'n' };
      },
    };
    readFeed(ok, 't', 'D');
    readFeed(ok, 't', null);
    expect(seen).toEqual([
      ['t', 'D'],
      ['t', undefined],
    ]);
    for (const m of [
      'gog drive changes list failed (exit 5): gone',
      'gog drive changes list failed (exit 1): googleapi: Error 400: Invalid pageToken',
      'gog drive changes list failed (exit 1): Error 404: page token not found',
    ])
      expect(() => readFeed(failing(m), 't', null)).toThrow(TokenInvalidError);
    expect(() =>
      readFeed(failing('failed (exit 1): Error 400: bad query'), 't', null),
    ).toThrow(/bad query/);
    expect(() =>
      readFeed(failing('failed (exit 1): Error 400: bad query'), 't', null),
    ).not.toThrow(TokenInvalidError);
  });
});

describe('reduceChanges', () => {
  it('keeps the last change per item in order, and drops drive changes', () => {
    expect(
      reduceChanges([
        { fileId: 'a', time: '1' },
        { fileId: 'b', time: '2' },
        { fileId: 'a', time: '3' },
        { type: 'drive', driveId: 'D' },
        { changeType: 'drive', fileId: 'c' },
        { time: 'no id' },
      ]),
    ).toEqual([
      { fileId: 'b', time: '2' },
      { fileId: 'a', time: '3' },
    ]);
  });
});

describe('resolveChanges', () => {
  const full = {
    id: 'a',
    name: 'n',
    mimeType: 'text/plain',
    modifiedTime: 't',
    parents: ['P'],
  };

  it('uses complete entries, looks up the rest, and counts a missing one as gone', () => {
    const calls: string[] = [];
    const client = {
      getFile: (id: string) => {
        calls.push(id);
        if (id === 'gone')
          throw new Error('gog drive raw gone failed (exit 5): x');
        return { ...full, id, trashed: true };
      },
    };
    const r = resolveChanges(client, [
      { fileId: 'a', file: full },
      { fileId: 'b', file: { name: 'n' } },
      { fileId: 'gone' },
      { fileId: 'r', removed: true },
    ]);
    expect(calls).toEqual(['b', 'gone']);
    expect(r).toEqual({
      lookups: 2,
      items: [
        {
          id: 'a',
          gone: false,
          trashed: false,
          name: 'n',
          mimeType: 'text/plain',
          modifiedTime: 't',
          parent: 'P',
        },
        {
          id: 'b',
          gone: false,
          trashed: true,
          name: 'n',
          mimeType: 'text/plain',
          modifiedTime: 't',
          parent: 'P',
        },
        { id: 'gone', gone: true },
        { id: 'r', gone: true },
      ],
    });
  });

  it('rethrows other lookup failures, and refuses more than maxLookups', () => {
    const client = {
      getFile: () => {
        throw new Error('failed (exit 8): busy');
      },
    };
    expect(() => resolveChanges(client, [{ fileId: 'x' }])).toThrow(/busy/);
    expect(
      resolveChanges(client, [{ fileId: 'x' }, { fileId: 'y' }], 1),
    ).toBeUndefined();
  });

  it('isNotFound reads exit 5 and 404', () => {
    expect(isNotFound(new Error('failed (exit 5): x'))).toBe(true);
    expect(isNotFound(new Error('googleapi: Error 404: File not found'))).toBe(
      true,
    );
    expect(isNotFound(new Error('failed (exit 1): Error 500'))).toBe(false);
    expect(isNotFound(new Error('failed (exit 1): stalled after 404 ms'))).toBe(
      false,
    );
  });
});
