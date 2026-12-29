import { describe, expect, it, vi } from 'vitest';

vi.mock('@karmaniverous/jeeves', () => ({
  nowIso: () => '2026-10-04T00:00:00.000Z',
}));
vi.mock('./email-fetch.js', () => ({ fetchThreadMetadata: vi.fn() }));
vi.mock('./email-triage.js', () => ({
  classifyBucket: () => 'Bucket',
  computeLabelsToApply: () => ['Receipts'],
  classifyCandidates: () => ({ receiptCandidate: true, junkCandidate: false }),
}));

import { noneReportOnly } from '../../config/report-only.test-helper.js';
import type { GogRunner } from '../../lib/gog.js';
import type { EmailStoreClient } from '../email-state.js';
import {
  BACKFILL_STATE_NAMESPACE,
  backfillAccount,
  backfillCursorKey,
  type BackfillDeps,
} from './backfill-window.js';
import { fetchThreadMetadata } from './email-fetch.js';

const NOW = new Date('2026-10-04T00:00:00.000Z');
const SETTINGS = { lookbackDays: 10, windowDays: 4 };
const ACCOUNT = 'me@example.com';
const CURSOR = `${BACKFILL_STATE_NAMESPACE}|${backfillCursorKey(ACCOUNT)}`;

/** Minimal in-memory runner store. */
function fakeClient() {
  const state = new Map<string, string>();
  const items = new Map<string, string>();
  const queue: { name: string; payload: unknown }[] = [];
  const client = {
    getState: vi.fn(
      (ns: string, key: string) => state.get(`${ns}|${key}`) ?? null,
    ),
    setState: vi.fn((ns: string, key: string, v: string) => {
      state.set(`${ns}|${key}`, v);
    }),
    getItem: vi.fn(
      (ns: string, key: string, id: string) =>
        items.get(`${ns}|${key}|${id}`) ?? null,
    ),
    setItem: vi.fn((ns: string, key: string, id: string, v?: string) => {
      items.set(`${ns}|${key}|${id}`, v ?? '');
    }),
    enqueue: vi.fn((name: string, payload: unknown) => {
      queue.push({ name, payload });
      return queue.length;
    }),
  } satisfies EmailStoreClient;
  return { client, state, items, queue };
}

function deps(
  client: EmailStoreClient,
  gog: GogRunner,
  over: Partial<BackfillDeps> = {},
): BackfillDeps {
  return {
    client,
    gog,
    now: NOW,
    live: true,
    reportOnly: noneReportOnly,
    ...over,
  };
}

describe('backfillAccount', () => {
  it(
    'leaves the cursor in place when the search fails',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          "A search fails, the read position moves on anyway, and that period's mail is never fetched.",
      },
    },
    () => {
      const { client, state } = fakeClient();
      const gog = () => {
        throw new Error('gog down');
      };
      expect(() =>
        backfillAccount(ACCOUNT, SETTINGS, deps(client, gog)),
      ).toThrow(/gog down/);
      expect(state.size).toBe(0);
    },
  );

  it(
    'a failure on a later page keeps the cursor; the retry skips stored threads',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          "A later page fails, the read position moves on anyway, and the rest of that period's mail is never fetched.",
      },
    },
    () => {
      const { client, state } = fakeClient();
      let fail = true;
      const gog: GogRunner = (args) => {
        if (!args.includes('p2'))
          return JSON.stringify({
            threads: [{ id: 'a' }],
            nextPageToken: 'p2',
          });
        if (fail) {
          fail = false;
          throw new Error('page 2 failed');
        }
        return JSON.stringify({ threads: [{ id: 'b' }], nextPageToken: '' });
      };
      expect(() =>
        backfillAccount(ACCOUNT, SETTINGS, deps(client, gog)),
      ).toThrow(/page 2 failed/);
      expect(state.has(CURSOR)).toBe(false);

      const r = backfillAccount(ACCOUNT, SETTINGS, deps(client, gog));
      expect(r).toMatchObject({ found: 2, known: 1, new: 1 });
      expect(state.get(CURSOR)).toBe(r.window?.after.toISOString());
    },
  );

  it(
    'a dry run queues no label and stores no thread or cursor',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'A dry run labels mail, or moves the read position past mail that is then never fetched.',
      },
    },
    () => {
      vi.mocked(fetchThreadMetadata).mockClear();
      const { client, state, items, queue } = fakeClient();
      const gog = () => JSON.stringify({ threads: [{ id: 'a' }] });
      const r = backfillAccount(ACCOUNT, SETTINGS, {
        ...deps(client, gog),
        live: false,
      });
      expect(r.new).toBe(1);
      expect([state.size, items.size, queue.length]).toEqual([0, 0, 0]);
      expect(fetchThreadMetadata).not.toHaveBeenCalled();
    },
  );
});
