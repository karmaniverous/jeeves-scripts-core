import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { constants } from '../../lib/constants.js';
import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import { useTempConfig } from '../../lib/temp-config.test-helper.js';
import { drainUpdates, type DrainUpdatesDeps } from './drain-updates.js';
import { EMAIL_UPDATES_QUEUE } from './label-actions.js';

const baseDir = useTempConfig();
const ACCOUNT = 'me@example.com';
let runner: ReturnType<typeof fakeRunnerClient>;
let gogCalls: string[][];
let sleeps: number[];

const deps = (
  answer: (args: string[]) => string = () => '',
  over: Partial<DrainUpdatesDeps> = {},
): DrainUpdatesDeps => ({
  reportOnly: false,
  accountReportOnly: () => false,
  gmailAccounts: 1,
  gog: (args) => {
    gogCalls.push(args);
    return answer(args);
  },
  runner: () => runner.client,
  eventsDir: path.join(baseDir(), 'events'),
  now: () => '2026-07-01T00:00:00.000Z',
  sleep: (ms) => sleeps.push(ms),
  ...over,
});

const enqueue = (payload: Record<string, unknown>) =>
  runner.client.enqueue(EMAIL_UPDATES_QUEUE, {
    account: ACCOUNT,
    threadId: 't1',
    messageId: 'm1',
    source: 'triage',
    ...payload,
  });

beforeEach(() => {
  // gog has an OAuth client, so planDrain runs when accounts exist.
  const client = constants().GOG_CLIENT_PATH;
  fs.mkdirSync(path.dirname(client), { recursive: true });
  fs.writeFileSync(client, '{}');
  runner = fakeRunnerClient();
  gogCalls = [];
  sleeps = [];
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('drainUpdates', () => {
  it(
    'leaves the queue alone when report-only, and skips without Gmail accounts',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'Mail is labelled and archived although the instance is set to leave mail alone.',
      },
    },
    () => {
      enqueue({ action: 'archive' });
      drainUpdates(deps(undefined, { reportOnly: true }));
      drainUpdates(deps(undefined, { gmailAccounts: 0 }));
      expect(console.log).toHaveBeenCalledWith(
        '[report-only] emailConfig.reportOnly is true: no Gmail changes applied; queue left untouched',
      );
      expect(console.log).toHaveBeenCalledWith(
        '[skip] No Gmail accounts configured',
      );
      expect(runner.queues.get(EMAIL_UPDATES_QUEUE)?.[0]?.status).toBe(
        'pending',
      );
    },
  );

  it(
    "drops a report-only account's queued items without calling gog, and applies the others",
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'Mail is labelled and archived in an account that is set to be left alone.',
      },
    },
    () => {
      const SHARED = 'shared@example.com';
      enqueue({ account: SHARED, action: 'addLabel', label: 'Receipts' });
      enqueue({ account: SHARED, action: 'archive' });
      enqueue({ action: 'archive' });
      drainUpdates(deps(undefined, { accountReportOnly: (a) => a === SHARED }));
      expect(gogCalls.every((c) => c.at(-1) === ACCOUNT)).toBe(true);
      expect(gogCalls).toHaveLength(1);
      expect(
        (runner.queues.get(EMAIL_UPDATES_QUEUE) ?? []).map((i) => i.status),
      ).toEqual(['done', 'done', 'done']);
      expect(console.log).toHaveBeenCalledWith(
        `[report-only] dropped addLabel Receipts on ${SHARED} thread t1 (account is report-only)`,
      );
      expect(console.log).toHaveBeenCalledWith(
        `[report-only] dropped archive on ${SHARED} thread t1 (account is report-only)`,
      );
      const run = JSON.parse(
        fs
          .readFileSync(path.join(baseDir(), 'events', '_runs.jsonl'), 'utf8')
          .trim()
          .split('\n')
          .at(-1) ?? '',
      ) as Record<string, unknown>;
      expect(run).toMatchObject({ processed: 1, succeeded: 1, dropped: 2 });
      expect(sleeps).toEqual([]);
    },
  );

  it(
    'logs a failed label check and fails entries whose modify fails',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A change that Gmail refused counts as made.',
      },
    },
    () => {
      enqueue({ action: 'addLabel', label: 'X' });
      drainUpdates(
        deps(() => {
          throw new Error('rate limited');
        }),
      );
      expect(console.error).toHaveBeenCalledWith(
        'Failed label check "X" for me@example.com:',
        'rate limited',
      );
      expect(runner.queues.get(EMAIL_UPDATES_QUEUE)?.[0]).toMatchObject({
        status: 'failed',
        error: 'rate limited',
      });
    },
  );
});
