import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import { useTempConfig } from '../../lib/temp-config.test-helper.js';
import { getThreadsPath } from '../email-cache.js';
import { type DownloadDeps, downloadThreads } from './download.js';

const baseDir = useTempConfig();
const ACCOUNT = 'me@example.com';
const NOW = '2026-10-04T00:00:00.000Z';

const message = (id: string) => ({
  id,
  snippet: `snippet ${id}`,
  internalDate: '1790000000000',
  labelIds: ['INBOX'],
  payload: {
    mimeType: 'text/plain',
    headers: [
      { name: 'Subject', value: `Subject ${id}` },
      { name: 'From', value: 'a@example.com' },
    ],
    body: { data: Buffer.from(`Body ${id}`).toString('base64url') },
  },
});

let runner: ReturnType<typeof fakeRunnerClient>;
let gogCalls: string[][];

const deps = (
  answer: DownloadDeps['gog'],
  over: Partial<DownloadDeps> = {},
): DownloadDeps => ({
  hasGmail: () => true,
  gog: (args) => {
    gogCalls.push(args);
    return answer(args);
  },
  runner: () => runner.client,
  eventsDir: path.join(baseDir(), 'events'),
  now: () => NOW,
  sleep: () => undefined,
  ...over,
});

const queue = (threadId: string) =>
  runner.client.enqueue('email-pending', { account: ACCOUNT, threadId });
const statuses = () =>
  (runner.queues.get('email-pending') ?? []).map((i) => i.status);
const exists = (threadId: string, messageId: string) =>
  fs.existsSync(
    path.join(getThreadsPath(ACCOUNT, threadId), `${messageId}.json`),
  );
const lastRun = () =>
  JSON.parse(
    fs
      .readFileSync(
        path.join(baseDir(), 'events', '_runs-download.jsonl'),
        'utf8',
      )
      .trim()
      .split('\n')
      .at(-1) ?? '{}',
  ) as Record<string, unknown>;

beforeEach(() => {
  runner = fakeRunnerClient();
  gogCalls = [];
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('downloadThreads', () => {
  it(
    'downloads each cached message id not on disk',
    {
      meta: {
        harm: 'data-loss',
        catches: 'New messages of a known thread are never saved.',
      },
    },
    () => {
      const dir = getThreadsPath(ACCOUNT, 't2');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'thread.json'),
        JSON.stringify({ messages: { a: {}, b: {}, c: {} } }),
      );
      queue('t2');
      downloadThreads(
        deps((args) => {
          if (args[2] === 'a') return JSON.stringify({ message: message('a') });
          if (args[2] === 'b') return JSON.stringify(message('b'));
          return '';
        }),
      );
      expect(exists('t2', 'a') && exists('t2', 'b')).toBe(true);
      expect(statuses()).toEqual(['done']);
      expect(lastRun()).toMatchObject({
        downloadedMessages: 2,
        failedMessages: 1,
      });
    },
  );

  it(
    'fails a known thread none of whose new messages came',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'New messages of a known thread could not be fetched, but count as done and are never saved.',
      },
    },
    () => {
      const dir = getThreadsPath(ACCOUNT, 't3');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'thread.json'),
        JSON.stringify({ messages: { a: {} } }),
      );
      queue('t3');
      downloadThreads(deps(() => ''));
      expect(statuses()).toEqual(['failed']);
    },
  );

  it.each([
    [
      () => {
        throw new Error('boom');
      },
      'boom',
    ],
    [() => '', 'gog thread returned null'],
    [
      () => JSON.stringify({ thread: { messages: [] } }),
      'thread response had no messages',
    ],
  ])(
    'fails an uncached thread whose fetch fails (%#)',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A thread that could not be fetched counts as done, so its mail is never saved.',
      },
    },
    (answer, reason) => {
      queue(`u-${reason}`);
      downloadThreads(deps(answer));
      expect(runner.queues.get('email-pending')?.[0]).toMatchObject({
        status: 'failed',
        error: reason,
      });
      expect(lastRun()).toMatchObject({ failedThreads: 1 });
    },
  );
});
