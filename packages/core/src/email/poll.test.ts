import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountConfig } from '../config/index.js';
import { fakeRunnerClient } from '../lib/fake-runner-client.test-helper.js';
import { type EmailPollDeps, pollEmail } from './poll.js';
import { gmail, imap, pollDeps, stats } from './poll.test-helper.js';

let dir: string;
let runner: ReturnType<typeof fakeRunnerClient>;

const deps = (over: Partial<EmailPollDeps> = {}): EmailPollDeps =>
  pollDeps(dir, runner.client, over);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'email-poll-'));
  runner = fakeRunnerClient();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('pollEmail', () => {
  describe('one failing account (#66)', () => {
    const runLines = (file: string) =>
      fs
        .readFileSync(path.join(dir, 'events', file), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as Record<string, unknown>);
    const oldEvents = () => {
      fs.mkdirSync(path.join(dir, 'events'), { recursive: true });
      const file = path.join(dir, 'events', 'thread-events.jsonl');
      fs.writeFileSync(file, '{"at":"2000-01-01T00:00:00.000Z"}\n');
      return file;
    };

    it(
      'gog: polls every other account, trims, then fails naming the account',
      {
        meta: {
          harm: 'silent-failure',
          catches:
            'One Gmail account can no longer sign in, and the job is recorded as ok or skips the other accounts.',
        },
      },
      async () => {
        const events = oldEvents();
        const pollGog = vi.fn((ctx: { account: string }) => {
          if (ctx.account === 'b@x.com')
            throw new Error(
              'invalid_grant: Token has been expired or revoked.\nmore',
            );
        });
        const d = deps({
          config: () => ({
            accounts: [gmail('a@x.com'), gmail('b@x.com'), gmail('c@x.com')],
            emailConfig: { reportOnly: false, digest: { slackChannelId: '' } },
          }),
          pollGog,
        });

        await expect(pollEmail(d)).rejects.toHaveProperty(
          'message',
          'email/poll: 1 account(s) failed: [gog] b@x.com: invalid_grant: Token has been expired or revoked.',
        );
        expect(pollGog.mock.calls.map(([c]) => c.account)).toEqual([
          'a@x.com',
          'b@x.com',
          'c@x.com',
        ]);
        expect(console.error).toHaveBeenCalledWith(
          '[gog] b@x.com error: invalid_grant: Token has been expired or revoked.\nmore',
        );
        const failed = 'b@x.com';
        expect(runLines(`_runs-${failed}.jsonl`)).toEqual([
          {
            at: '2026-06-01T00:00:00.000Z',
            kind: 'gog-poll',
            account: 'b@x.com',
            error: 'invalid_grant: Token has been expired or revoked.\nmore',
          },
        ]);
        expect(fs.readFileSync(events, 'utf8')).toBe('');
        expect(runner.closed()).toBe(true);
      },
    );

    it(
      'IMAP: a failure now fails the run, after every account is polled',
      {
        meta: {
          harm: 'silent-failure',
          catches:
            'One IMAP account can no longer sign in, and the job is recorded as ok.',
        },
      },
      async () => {
        const pollImap = vi.fn((a: AccountConfig) =>
          a.email === 'i@x.com'
            ? Promise.reject(new Error('auth failed'))
            : Promise.resolve(stats),
        );
        const d = deps({
          config: () => ({
            accounts: [imap('i@x.com'), imap('j@x.com'), gmail('a@x.com')],
            emailConfig: { reportOnly: false, digest: { slackChannelId: '' } },
          }),
          pollImap,
        });

        await expect(pollEmail(d)).rejects.toThrow(
          'email/poll: 1 account(s) failed: [imap] i@x.com: auth failed',
        );
        expect(pollImap).toHaveBeenCalledTimes(2);
        expect(d.pollGog).toHaveBeenCalledTimes(1);
        expect(console.error).toHaveBeenCalledWith(
          '[imap] i@x.com error: auth failed',
        );
        expect(runLines('_runs-imap-poll.jsonl')[0]).toEqual({
          at: '2026-06-01T00:00:00.000Z',
          kind: 'imap-poll',
          account: 'i@x.com',
          error: 'auth failed',
        });
        expect(
          runLines('_runs-imap-poll.jsonl').map((l) => [l.account, l.error]),
        ).toEqual([
          ['i@x.com', 'auth failed'],
          ['j@x.com', undefined],
        ]);
      },
    );
  });
});
