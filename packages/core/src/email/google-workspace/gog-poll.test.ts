import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { noneReportOnly } from '../../config/report-only.test-helper.js';
import type { EmailStoreClient } from '../email-state.js';
import type { ThreadSummary } from './gmail-search.js';

const mocks = vi.hoisted(() => ({
  dir: '',
  threads: [] as unknown[],
  bucket: null as string | null,
  important: true,
  enqueueLabelActions: vi.fn(() => ({
    applied: { receipt: 'now' },
    enqueued: 1,
  })),
  fetchThreadMetadata: vi.fn(() => ({ newMessages: 2 })),
  gogWithRetry: vi.fn(() => '{}'),
}));

vi.mock('../../lib/constants.js', () => ({
  constants: () => ({ EMAIL_EVENTS_DIR: mocks.dir }),
}));
vi.mock('../../lib/gog.js', () => ({ gogWithRetry: mocks.gogWithRetry }));
vi.mock('./gmail-search.js', () => ({
  searchArgs: (account: string, query: string, max: number) => [
    'search',
    account,
    query,
    String(max),
  ],
  parseSearchPage: () => ({ threads: mocks.threads }),
}));
vi.mock('./email-triage.js', () => ({
  classifyCandidates: () => ({ receiptCandidate: true, junkCandidate: false }),
  classifyBucket: () => mocks.bucket,
  computeLabelsToApply: () => ['receipt'],
  looksImportantBySummary: () => mocks.important,
}));
vi.mock('./label-actions.js', () => ({
  enqueueLabelActions: mocks.enqueueLabelActions,
}));
vi.mock('./email-fetch.js', () => ({
  fetchThreadMetadata: mocks.fetchThreadMetadata,
}));

const { pollThread } = await import('./gog-poll.js');

/** In-memory runner store. */
const memoryClient = () => {
  const items = new Map<string, string>();
  const state = new Map<string, string>();
  const client: EmailStoreClient = {
    getItem: (ns: string, c: string, k: string) =>
      items.get(`${ns}/${c}/${k}`) ?? null,
    setItem: (ns: string, c: string, k: string, v: string) =>
      void items.set(`${ns}/${c}/${k}`, v),
    getState: (ns: string, k: string) => state.get(`${ns}/${k}`) ?? null,
    setState: (ns: string, k: string, v: string) =>
      void state.set(`${ns}/${k}`, v),
    enqueue: () => 1,
  };
  return { client, items, state };
};

const thread = (over: Partial<ThreadSummary> = {}): ThreadSummary => ({
  threadId: 't1',
  subject: 'Receipt',
  snippet: 'Thanks',
  from: 'shop@x',
  to: 'me@x',
  date: '2026-10-01',
  messageCount: 1,
  labels: ['INBOX'],
  ...over,
});

const events = (file: string) =>
  fs
    .readFileSync(path.join(mocks.dir, file), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);

beforeEach(() => {
  mocks.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gog-poll-'));
  mocks.bucket = null;
  mocks.important = true;
});

afterEach(() => {
  fs.rmSync(mocks.dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe('pollThread', () => {
  const ctx = (client: EmailStoreClient, reportOnly = noneReportOnly) => ({
    account: 'me@x',
    client,
    reportOnly,
    query: 'in:anywhere',
    max: 100,
  });

  it(
    'logs, labels, records and deep-fetches a new thread',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'New mail is marked as seen without having been fetched.',
      },
    },
    () => {
      const { client, items } = memoryClient();
      expect(pollThread(ctx(client), thread())).toEqual({
        isNew: true,
        isUpdate: false,
        labelsEnqueued: 1,
        deepFetched: true,
        newMessages: 2,
      });
      expect(events('me@x.jsonl')).toEqual([
        expect.objectContaining({
          kind: 'thread',
          threadId: 't1',
          source: 'poll',
        }),
      ]);
      expect(mocks.enqueueLabelActions).toHaveBeenCalledWith(
        client,
        expect.objectContaining({
          messageId: 't1',
          labels: ['receipt'],
          reportOnly: noneReportOnly,
        }),
      );
      expect(mocks.fetchThreadMetadata).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: 't1', receiptCandidate: true }),
      );
      expect(JSON.parse([...items.values()][0] ?? '')).toMatchObject({
        messageCount: 1,
        receiptCandidate: true,
        labelApplied: { receipt: 'now' },
      });
    },
  );
});
