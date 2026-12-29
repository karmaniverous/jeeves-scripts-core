import { afterEach, describe, expect, it, vi } from 'vitest';

import { getAllEvents } from './calendar-api.js';

/** Fake Calendar API: serves `pages[pageToken ?? '']` and records URLs. */
function fakeApi(pages: Record<string, unknown>, status = 200) {
  const urls: URL[] = [];
  const auth: string[] = [];
  const fetchMock = vi.fn((input: URL, init?: RequestInit) => {
    const url = new URL(input);
    urls.push(url);
    auth.push(new Headers(init?.headers).get('Authorization') ?? '');
    const body = pages[url.searchParams.get('pageToken') ?? ''];
    return Promise.resolve(
      new Response(status === 200 ? JSON.stringify(body) : 'denied', {
        status,
      }),
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return { urls, auth };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getAllEvents', () => {
  it(
    'pages through the events with the query kept on every page',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Only the first page of a calendar is read, and nothing says that events are missing.',
      },
    },
    async () => {
      const api = fakeApi({
        '': { items: [{ id: 'e1' }], nextPageToken: 'n' },
        n: { items: [{ id: 'e2' }] },
      });
      const events = await getAllEvents('tok', 'team@x.test', 'T0', 'T1');
      expect(events.map((e) => e.id)).toEqual(['e1', 'e2']);
      expect(api.urls[0]!.pathname).toBe(
        '/calendar/v3/calendars/team%40x.test/events',
      );
      for (const u of api.urls) {
        expect(u.searchParams.get('timeMin')).toBe('T0');
        expect(u.searchParams.get('timeMax')).toBe('T1');
        expect(u.searchParams.get('singleEvents')).toBe('true');
      }
      expect(api.urls[1]!.searchParams.get('pageToken')).toBe('n');
    },
  );
});
