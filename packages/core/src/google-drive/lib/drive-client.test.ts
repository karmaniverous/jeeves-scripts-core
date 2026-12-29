import { describe, expect, it } from 'vitest';

import { createDriveClient, MAX_PAGES } from './drive-client.js';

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
  it(
    'calls a listing incomplete when a page token repeats or the pages never end',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Half a listing counts as complete, so the files missing from it are deleted from the mirror.',
      },
    },
    () => {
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
    },
  );
});
