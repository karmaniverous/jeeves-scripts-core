import { describe, expect, it } from 'vitest';

import type { GogRunner } from '../../lib/gog.js';
import { searchArgs, searchThreadPages } from './gmail-search.js';

/** gog stub returning the given pages in order. */
function pagedGog(
  pages: { ids: string[]; next: string }[],
): GogRunner & { calls: string[][] } {
  const calls: string[][] = [];
  let i = 0;
  const fn = (args: string[]) => {
    calls.push(args);
    const p = pages[i++] ?? { ids: [], next: '' };
    return JSON.stringify({
      threads: p.ids.map((id) => ({ id })),
      nextPageToken: p.next,
    });
  };
  return Object.assign(fn, { calls });
}

describe('searchThreadPages', () => {
  it(
    'follows nextPageToken until empty, one page at a time',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Only the first page of a search is read, and nothing says that mail is missing.',
      },
    },
    () => {
      const gog = pagedGog([
        { ids: ['t1', 't2'], next: 'p2' },
        { ids: ['t3'], next: 'p3' },
        { ids: ['t4'], next: '' },
      ]);
      const pages = searchThreadPages(gog, 'me@example.com', 'q', 2);

      const first = pages.next();
      expect(first.value).toEqual([
        expect.objectContaining({ threadId: 't1' }),
        expect.objectContaining({ threadId: 't2' }),
      ]);
      // Lazy: the second page is not fetched until asked for.
      expect(gog.calls).toHaveLength(1);

      const rest = [...pages].map((p) => p.map((t) => t.threadId));
      expect(rest).toEqual([['t3'], ['t4']]);
      expect(gog.calls).toHaveLength(3);
      expect(gog.calls[0]).toEqual(searchArgs('me@example.com', 'q', 2));
      expect(gog.calls[1]!.slice(-2)).toEqual(['--page', 'p2']);
      expect(gog.calls[2]!.slice(-2)).toEqual(['--page', 'p3']);
    },
  );

  it(
    'throws on a repeated page token instead of looping forever',
    {
      meta: {
        harm: 'outage',
        catches:
          'A page token that repeats keeps the mail job running for ever.',
      },
    },
    () => {
      const gog = pagedGog([
        { ids: ['t1'], next: 'p2' },
        { ids: ['t2'], next: 'p3' },
        { ids: ['t3'], next: 'p2' },
      ]);
      const seen: string[] = [];
      expect(() => {
        for (const page of searchThreadPages(gog, 'a', 'q', 1)) {
          seen.push(...page.map((t) => t.threadId));
        }
      }).toThrow(/repeated page token for a/);
      expect(seen).toEqual(['t1', 't2', 't3']);
      expect(gog.calls).toHaveLength(3);
    },
  );
});
